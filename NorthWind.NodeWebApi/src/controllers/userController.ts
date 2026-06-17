import { Response } from 'express';
import { AuthenticatedRequest, tokenBlacklist } from '../middleware/auth';
import { poolMembership } from '../config/db';
import { hashIdentityPassword, verifyIdentityPassword } from '../services/passwordHasher';
import sql from 'mssql';
import crypto from 'crypto';

// Helper para enviar errores de validación de membresía en formato RFC 7807 (ProblemDetails)
const sendMembershipValidationError = (
  res: Response, 
  propertyName: string, 
  errorMessage: string,
  title = 'Error de validación',
  detail = 'Se encontraron uno o más errores de validación.'
) => {
  return res.status(400).json({
    status: 400,
    type: 'https://datatracker.ietf.org/doc/html/rfc7231#section-6.5.1',
    title,
    detail,
    instance: 'ProblemDetails/UserController',
    errors: [
      {
        PropertyName: propertyName,
        ErrorMessage: errorMessage
      }
    ]
  });
};

// ==========================================
// 1. REGISTRO DE USUARIOS ADMINISTRATIVOS
// ==========================================
export const registerUser = async (req: AuthenticatedRequest, res: Response) => {
  const { Email, Password, FirstName, LastName, Cedula } = req.body;

  if (!Email || !Password || !FirstName || !LastName || !Cedula) {
    return sendMembershipValidationError(res, 'General', 'Todos los campos son requeridos');
  }

  try {
    const emailNormalized = Email.toUpperCase();

    // Validar si el email ya existe
    const emailCheck = await poolMembership.request()
      .input('EmailNormalized', sql.NVarChar, emailNormalized)
      .query('SELECT Id FROM AspNetUsers WHERE NormalizedEmail = @EmailNormalized');

    if (emailCheck.recordset.length > 0) {
      return sendMembershipValidationError(res, 'Email', 'El correo ya está registrado', 'Error de registro', 'No se pudo registrar el usuario');
    }

    // Validar si la cédula ya existe
    const cedulaCheck = await poolMembership.request()
      .input('Cedula', sql.NVarChar, Cedula)
      .query('SELECT Id FROM AspNetUsers WHERE Cedula = @Cedula');

    if (cedulaCheck.recordset.length > 0) {
      return sendMembershipValidationError(res, 'Cedula', 'La cédula ya está registrada', 'Error de registro', 'No se pudo registrar el usuario');
    }

    // Crear ID y hashes
    const userId = crypto.randomUUID();
    const securityStamp = crypto.randomUUID();
    const concurrencyStamp = crypto.randomUUID();
    const passwordHash = hashIdentityPassword(Password);

    // Insertar usuario
    await poolMembership.request()
      .input('Id', sql.NVarChar, userId)
      .input('UserName', sql.NVarChar, Email)
      .input('NormalizedUserName', sql.NVarChar, emailNormalized)
      .input('Email', sql.NVarChar, Email)
      .input('NormalizedEmail', sql.NVarChar, emailNormalized)
      .input('PasswordHash', sql.NVarChar, passwordHash)
      .input('SecurityStamp', sql.NVarChar, securityStamp)
      .input('ConcurrencyStamp', sql.NVarChar, concurrencyStamp)
      .input('FirstName', sql.NVarChar, FirstName)
      .input('LastName', sql.NVarChar, LastName)
      .input('Cedula', sql.NVarChar, Cedula)
      .query(`
        INSERT INTO AspNetUsers (
          Id, UserName, NormalizedUserName, Email, NormalizedEmail, EmailConfirmed, 
          PasswordHash, SecurityStamp, ConcurrencyStamp, PhoneNumberConfirmed, 
          TwoFactorEnabled, LockoutEnabled, AccessFailedCount, FirstName, LastName, Cedula
        ) VALUES (
          @Id, @UserName, @NormalizedUserName, @Email, @NormalizedEmail, 1, 
          @PasswordHash, @SecurityStamp, @ConcurrencyStamp, 0, 
          0, 1, 0, @FirstName, @LastName, @Cedula
        )
      `);

    // Asegurar que el rol "Employee" existe
    const roleCheck = await poolMembership.request()
      .input('RoleName', sql.NVarChar, 'Employee')
      .query('SELECT Id FROM AspNetRoles WHERE Name = @RoleName');

    let roleId = '';
    if (roleCheck.recordset.length === 0) {
      roleId = crypto.randomUUID();
      await poolMembership.request()
        .input('Id', sql.NVarChar, roleId)
        .input('Name', sql.NVarChar, 'Employee')
        .input('NormalizedName', sql.NVarChar, 'EMPLOYEE')
        .input('ConcurrencyStamp', sql.NVarChar, crypto.randomUUID())
        .query('INSERT INTO AspNetRoles (Id, Name, NormalizedName, ConcurrencyStamp) VALUES (@Id, @Name, @NormalizedName, @ConcurrencyStamp)');
    } else {
      roleId = roleCheck.recordset[0].Id;
    }

    // Asignar rol
    await poolMembership.request()
      .input('UserId', sql.NVarChar, userId)
      .input('RoleId', sql.NVarChar, roleId)
      .query('INSERT INTO AspNetUserRoles (UserId, RoleId) VALUES (@UserId, @RoleId)');

    return res.status(200).json({ message: 'Usuario registrado exitosamente' });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};

// ==========================================
// 2. LOGIN DE USUARIOS ADMINISTRATIVOS
// ==========================================
import jwt from 'jsonwebtoken';
const JWT_SECRET = process.env.JWT_SECRET || 'KeyMustBeAtLeast32CharactersLong';
const JWT_ISSUER = process.env.JWT_ISSUER || 'NorthWindSales';
const JWT_AUDIENCE = process.env.JWT_AUDIENCE || 'NorthWindSalesClient';
const JWT_EXPIRE_IN_MINUTES = parseInt(process.env.JWT_EXPIRE_IN_MINUTES || '1440', 10);

export const loginUser = async (req: AuthenticatedRequest, res: Response) => {
  const { Email, Password } = req.body;

  if (!Email || !Password) {
    return sendMembershipValidationError(res, 'Email', 'El correo y la contraseña son requeridos');
  }

  try {
    const emailNormalized = Email.toUpperCase();

    // Obtener usuario
    const userResult = await poolMembership.request()
      .input('EmailNormalized', sql.NVarChar, emailNormalized)
      .query('SELECT * FROM AspNetUsers WHERE NormalizedEmail = @EmailNormalized');

    if (userResult.recordset.length === 0) {
      return sendMembershipValidationError(res, 'Password', 'Las credenciales de usuario proporcionadas son incorrectas.', 'Error de inicio de sesión.', 'El correo o la contraseña son incorrectos.');
    }

    const user = userResult.recordset[0];

    // Verificar si está bloqueado
    if (user.LockoutEnd && new Date(user.LockoutEnd) > new Date()) {
      return sendMembershipValidationError(res, 'Email', 'Su cuenta ha sido bloqueada debido a múltiples intentos fallidos de inicio de sesión. Por favor, contacte a un administrador para desbloquear su cuenta.', 'Error de inicio de sesión.', 'El correo o la contraseña son incorrectos.');
    }

    // Verificar contraseña
    const isValid = verifyIdentityPassword(Password, user.PasswordHash);

    if (!isValid) {
      const newFailedCount = (user.AccessFailedCount || 0) + 1;
      let lockoutEnd: Date | null = null;

      // Si excede 5 intentos, bloquear por 5 minutos
      if (newFailedCount >= 5) {
        lockoutEnd = new Date(Date.now() + 5 * 60 * 1000);
      }

      await poolMembership.request()
        .input('Id', sql.NVarChar, user.Id)
        .input('AccessFailedCount', sql.Int, newFailedCount)
        .input('LockoutEnd', sql.DateTimeOffset, lockoutEnd)
        .query('UPDATE AspNetUsers SET AccessFailedCount = @AccessFailedCount, LockoutEnd = @LockoutEnd WHERE Id = @Id');

      if (lockoutEnd) {
        return sendMembershipValidationError(res, 'Email', 'Su cuenta ha sido bloqueada debido a múltiples intentos fallidos de inicio de sesión. Por favor, contacte a un administrador para desbloquear su cuenta.', 'Error de inicio de sesión.', 'El correo o la contraseña son incorrectos.');
      } else {
        return sendMembershipValidationError(res, 'Password', 'Las credenciales de usuario proporcionadas son incorrectas.', 'Error de inicio de sesión.', 'El correo o la contraseña son incorrectos.');
      }
    }

    // Login exitoso, resetear intentos fallidos
    await poolMembership.request()
      .input('Id', sql.NVarChar, user.Id)
      .query('UPDATE AspNetUsers SET AccessFailedCount = 0, LockoutEnd = NULL WHERE Id = @Id');

    // Obtener roles
    const rolesResult = await poolMembership.request()
      .input('UserId', sql.NVarChar, user.Id)
      .query(`
        SELECT r.Name 
        FROM AspNetRoles r
        JOIN AspNetUserRoles ur ON r.Id = ur.RoleId
        WHERE ur.UserId = @UserId
      `);

    const roles = rolesResult.recordset.map((r) => r.Name);

    // Generar Token JWT con claims que esperan los filtros de C#
    const payload = {
      sub: user.Id,
      'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier': user.Id,
      unique_name: user.Email,
      'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name': user.Email,
      FullName: `${user.FirstName} ${user.LastName}`,
      Cedula: user.Cedula || '',
      role: roles,
      'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/role': roles
    };

    const token = jwt.sign(payload, JWT_SECRET, {
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      expiresIn: `${JWT_EXPIRE_IN_MINUTES}m`
    });

    return res.status(200).json({ AccessToken: token });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};

// ==========================================
// 3. LOGOUT (INVALIDACIÓN DE TOKEN)
// ==========================================
export const logoutUser = async (req: AuthenticatedRequest, res: Response) => {
  const authHeader = req.headers.authorization;
  if (authHeader) {
    const token = authHeader.split(' ')[1];
    if (token) {
      tokenBlacklist.add(token);
    }
  }
  return res.status(200).send();
};

// ==========================================
// 4. OBTENER TODOS LOS USUARIOS (PAGINADO Y FILTRADO)
// ==========================================
export const getAllUsers = async (req: AuthenticatedRequest, res: Response) => {
  const pageNumber = parseInt(req.query.pageNumber as string || '1', 10);
  const pageSize = parseInt(req.query.pageSize as string || '10', 10);
  const userRole = req.user?.roles[0] || '';

  try {
    let queryFilter = '';
    
    // Filtros de rol según C#
    if (userRole === 'Administrator') {
      // Solo ve empleados
      queryFilter = `
        WHERE Id IN (
          SELECT UserId FROM AspNetUserRoles ur 
          JOIN AspNetRoles r ON ur.RoleId = r.Id 
          WHERE r.Name = 'Employee'
        )
      `;
    } else if (userRole === 'SuperUser') {
      // Ve todos excepto otros SuperUsers
      queryFilter = `
        WHERE Id NOT IN (
          SELECT UserId FROM AspNetUserRoles ur 
          JOIN AspNetRoles r ON ur.RoleId = r.Id 
          WHERE r.Name = 'SuperUser'
        )
      `;
    } else {
      return res.status(403).json({ error: 'No autorizado' });
    }

    // Contar total
    const countResult = await poolMembership.request()
      .query(`SELECT COUNT(*) as total FROM AspNetUsers ${queryFilter}`);
    const totalCount = countResult.recordset[0].total;

    // Obtener registros paginados
    const offset = (pageNumber - 1) * pageSize;
    const usersResult = await poolMembership.request()
      .input('Offset', sql.Int, offset)
      .input('PageSize', sql.Int, pageSize)
      .query(`
        SELECT Id, Email, FirstName, LastName, Cedula, AccessFailedCount, LockoutEnd
        FROM AspNetUsers
        ${queryFilter}
        ORDER BY Email
        OFFSET @Offset ROWS
        FETCH NEXT @PageSize ROWS ONLY
      `);

    const items = [];
    for (const u of usersResult.recordset) {
      // Obtener roles de este usuario
      const rResult = await poolMembership.request()
        .input('UserId', sql.NVarChar, u.Id)
        .query('SELECT r.Name FROM AspNetRoles r JOIN AspNetUserRoles ur ON r.Id = ur.RoleId WHERE ur.UserId = @UserId');
      
      const isLockedOut = u.LockoutEnd && new Date(u.LockoutEnd) > new Date();

      items.push({
        Id: u.Id,
        Email: u.Email,
        FirstName: u.FirstName,
        LastName: u.LastName,
        Cedula: u.Cedula,
        IsLockedOut: !!isLockedOut,
        LockoutEnd: u.LockoutEnd,
        AccessFailedCount: u.AccessFailedCount,
        Roles: rResult.recordset.map((r) => r.Name)
      });
    }

    return res.status(200).json({
      Items: items,
      TotalCount: totalCount,
      PageNumber: pageNumber,
      PageSize: pageSize
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};

// ==========================================
// 5. OBTENER USUARIO POR ID
// ==========================================
export const getUserById = async (req: AuthenticatedRequest, res: Response) => {
  const { userId } = req.params;

  try {
    const userResult = await poolMembership.request()
      .input('UserId', sql.NVarChar, userId)
      .query('SELECT Id, Email, FirstName, LastName, Cedula, AccessFailedCount, LockoutEnd FROM AspNetUsers WHERE Id = @UserId');

    if (userResult.recordset.length === 0) {
      return res.status(404).json({ error: 'Usuario no encontrado' });
    }

    const u = userResult.recordset[0];
    const rResult = await poolMembership.request()
      .input('UserId', sql.NVarChar, u.Id)
      .query('SELECT r.Name FROM AspNetRoles r JOIN AspNetUserRoles ur ON r.Id = ur.RoleId WHERE ur.UserId = @UserId');

    const isLockedOut = u.LockoutEnd && new Date(u.LockoutEnd) > new Date();

    return res.status(200).json({
      Id: u.Id,
      Email: u.Email,
      FirstName: u.FirstName,
      LastName: u.LastName,
      Cedula: u.Cedula,
      IsLockedOut: !!isLockedOut,
      LockoutEnd: u.LockoutEnd,
      AccessFailedCount: u.AccessFailedCount,
      Roles: rResult.recordset.map((r) => r.Name)
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};

// ==========================================
// 6. OBTENER USUARIOS BLOQUEADOS
// ==========================================
export const getLockedOutUsers = async (req: AuthenticatedRequest, res: Response) => {
  const pageNumber = parseInt(req.query.pageNumber as string || '1', 10);
  const pageSize = parseInt(req.query.pageSize as string || '10', 10);

  try {
    const countResult = await poolMembership.request()
      .query("SELECT COUNT(*) as total FROM AspNetUsers WHERE LockoutEnd IS NOT NULL AND LockoutEnd > GETUTCDATE()");
    const totalCount = countResult.recordset[0].total;

    const offset = (pageNumber - 1) * pageSize;
    const usersResult = await poolMembership.request()
      .input('Offset', sql.Int, offset)
      .input('PageSize', sql.Int, pageSize)
      .query(`
        SELECT Id, Email, FirstName, LastName, Cedula, AccessFailedCount, LockoutEnd
        FROM AspNetUsers
        WHERE LockoutEnd IS NOT NULL AND LockoutEnd > GETUTCDATE()
        ORDER BY Email
        OFFSET @Offset ROWS
        FETCH NEXT @PageSize ROWS ONLY
      `);

    const items = [];
    for (const u of usersResult.recordset) {
      const rResult = await poolMembership.request()
        .input('UserId', sql.NVarChar, u.Id)
        .query('SELECT r.Name FROM AspNetRoles r JOIN AspNetUserRoles ur ON r.Id = ur.RoleId WHERE ur.UserId = @UserId');

      items.push({
        Id: u.Id,
        Email: u.Email,
        FirstName: u.FirstName,
        LastName: u.LastName,
        Cedula: u.Cedula,
        IsLockedOut: true,
        LockoutEnd: u.LockoutEnd,
        AccessFailedCount: u.AccessFailedCount,
        Roles: rResult.recordset.map((r) => r.Name)
      });
    }

    return res.status(200).json({
      Items: items,
      TotalCount: totalCount,
      PageNumber: pageNumber,
      PageSize: pageSize
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};

// ==========================================
// 7. DESBLOQUEAR USUARIO
// ==========================================
export const unlockUser = async (req: AuthenticatedRequest, res: Response) => {
  const { Email } = req.body;

  if (!Email) {
    return sendMembershipValidationError(res, 'Email', 'El correo electrónico es requerido');
  }

  try {
    const userResult = await poolMembership.request()
      .input('Email', sql.NVarChar, Email)
      .query('SELECT Id FROM AspNetUsers WHERE Email = @Email');

    if (userResult.recordset.length === 0) {
      return sendMembershipValidationError(res, 'Email', 'Usuario no encontrado');
    }

    const userId = userResult.recordset[0].Id;

    await poolMembership.request()
      .input('Id', sql.NVarChar, userId)
      .query('UPDATE AspNetUsers SET LockoutEnd = NULL, AccessFailedCount = 0 WHERE Id = @Id');

    return res.status(200).send();
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};

// ==========================================
// 8. CAMBIAR ROL DE USUARIO
// ==========================================
export const changeUserRole = async (req: AuthenticatedRequest, res: Response) => {
  const { Email, NewRole } = req.body;

  if (!Email || !NewRole) {
    return sendMembershipValidationError(res, 'Email', 'El correo y el nuevo rol son requeridos');
  }

  const validRoles = ['SuperUser', 'Administrator', 'Employee'];
  if (!validRoles.includes(NewRole)) {
    return sendMembershipValidationError(res, 'Role', 'Rol inválido');
  }

  try {
    const userResult = await poolMembership.request()
      .input('Email', sql.NVarChar, Email)
      .query('SELECT Id FROM AspNetUsers WHERE Email = @Email');

    if (userResult.recordset.length === 0) {
      return sendMembershipValidationError(res, 'Email', 'Usuario no encontrado');
    }

    const userId = userResult.recordset[0].Id;

    if (Email === 'superuser@northwind.com' || Email === 'admin@gmail.com') {
      return sendMembershipValidationError(res, 'Role', 'No se puede cambiar el rol del administrador principal');
    }

    // Buscar el ID del nuevo rol
    const roleResult = await poolMembership.request()
      .input('RoleName', sql.NVarChar, NewRole)
      .query('SELECT Id FROM AspNetRoles WHERE Name = @RoleName');

    if (roleResult.recordset.length === 0) {
      return sendMembershipValidationError(res, 'Role', 'El rol destino no existe en el sistema');
    }

    const roleId = roleResult.recordset[0].Id;

    // Eliminar mapeos de roles anteriores
    await poolMembership.request()
      .input('UserId', sql.NVarChar, userId)
      .query('DELETE FROM AspNetUserRoles WHERE UserId = @UserId');

    // Insertar nuevo rol
    await poolMembership.request()
      .input('UserId', sql.NVarChar, userId)
      .input('RoleId', sql.NVarChar, roleId)
      .query('INSERT INTO AspNetUserRoles (UserId, RoleId) VALUES (@UserId, @RoleId)');

    return res.status(200).send();
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};

// ==========================================
// 9. ACTUALIZAR DATOS DE USUARIO (CON PERMISOS)
// ==========================================
import multer from 'multer';
const upload = multer();

export const updateUser = [
  upload.single('profilePicture'), // Procesa mulpart/form-data
  async (req: AuthenticatedRequest, res: Response) => {
    const { email, currentEmail, firstName, lastName, cedula, newPassword } = req.body;
    const adminEmail = req.user?.email || '';
    const adminRoles = req.user?.roles || [];

    if (!email || !currentEmail || !firstName || !lastName || !cedula) {
      return sendMembershipValidationError(res, 'General', 'Todos los campos básicos son requeridos');
    }

    try {
      // Buscar usuario original
      const userResult = await poolMembership.request()
        .input('CurrentEmail', sql.NVarChar, currentEmail)
        .query('SELECT * FROM AspNetUsers WHERE Email = @CurrentEmail');

      if (userResult.recordset.length === 0) {
        return sendMembershipValidationError(res, 'CurrentEmail', `Usuario con el correo ${currentEmail} no encontrado.`);
      }

      const userToUpdate = userResult.recordset[0];

      // Validar si cambia correo y que esté libre
      if (email !== currentEmail) {
        const emailOwner = await poolMembership.request()
          .input('Email', sql.NVarChar, email)
          .query('SELECT Id FROM AspNetUsers WHERE Email = @Email');

        if (emailOwner.recordset.length > 0) {
          return sendMembershipValidationError(res, 'Email', `El correo ${email} ya está en uso`);
        }
      }

      // Validar cédula libre (excluyendo al usuario actual)
      const cedulaOwner = await poolMembership.request()
        .input('Cedula', sql.NVarChar, cedula)
        .input('UserId', sql.NVarChar, userToUpdate.Id)
        .query('SELECT Id FROM AspNetUsers WHERE Cedula = @Cedula AND Id <> @UserId');

      if (cedulaOwner.recordset.length > 0) {
        return sendMembershipValidationError(res, 'Cedula', 'La cédula ya está registrada');
      }

      // Validaciones de seguridad de edición (C# MembershipService.cs línea 375)
      const isSuperUser = adminRoles.includes('SuperUser');
      const isAdmin = adminRoles.includes('Administrator');
      const isOwnProfile = currentEmail === adminEmail;

      if (!isSuperUser) {
        if (!isOwnProfile && !isAdmin) {
          return sendMembershipValidationError(res, 'Authorization', 'No tiene permisos para modificar este usuario');
        }

        if (isAdmin && !isOwnProfile) {
          // Validar si el destino es empleado (los Admins solo pueden modificar empleados)
          const targetRolesResult = await poolMembership.request()
            .input('UserId', sql.NVarChar, userToUpdate.Id)
            .query('SELECT r.Name FROM AspNetRoles r JOIN AspNetUserRoles ur ON r.Id = ur.RoleId WHERE ur.UserId = @UserId');
          
          const targetRoles = targetRolesResult.recordset.map((r) => r.Name);
          if (!targetRoles.includes('Employee')) {
            return sendMembershipValidationError(res, 'Authorization', 'Los administradores solo pueden modificar empleados');
          }
        }
      }

      // Actualizar datos básicos
      const emailNormalized = email.toUpperCase();
      await poolMembership.request()
        .input('Id', sql.NVarChar, userToUpdate.Id)
        .input('Email', sql.NVarChar, email)
        .input('EmailNormalized', sql.NVarChar, emailNormalized)
        .input('FirstName', sql.NVarChar, firstName)
        .input('LastName', sql.NVarChar, lastName)
        .input('Cedula', sql.NVarChar, cedula)
        .query(`
          UPDATE AspNetUsers 
          SET Email = @Email, NormalizedEmail = @EmailNormalized, UserName = @Email, 
              NormalizedUserName = @EmailNormalized, FirstName = @FirstName, 
              LastName = @LastName, Cedula = @Cedula 
          WHERE Id = @Id
        `);

      // Si viene contraseña nueva, hashearla y actualizarla
      if (newPassword && newPassword.trim().length > 0) {
        const passwordHash = hashIdentityPassword(newPassword);
        await poolMembership.request()
          .input('Id', sql.NVarChar, userToUpdate.Id)
          .input('PasswordHash', sql.NVarChar, passwordHash)
          .query('UPDATE AspNetUsers SET PasswordHash = @PasswordHash WHERE Id = @Id');
      }

      return res.status(200).send();
    } catch (err) {
      console.error(err);
      return res.status(500).json({ error: 'Error interno del servidor' });
    }
  }
];

// ==========================================
// 10. ELIMINAR USUARIO
// ==========================================
export const deleteUser = async (req: AuthenticatedRequest, res: Response) => {
  const email = req.query.email as string || req.body.email;

  if (!email) {
    return sendMembershipValidationError(res, 'Email', 'El correo es requerido');
  }

  try {
    const userCheck = await poolMembership.request()
      .input('Email', sql.NVarChar, email)
      .query('SELECT Id FROM AspNetUsers WHERE Email = @Email');

    if (userCheck.recordset.length === 0) {
      return sendMembershipValidationError(res, 'Email', 'Usuario no encontrado');
    }

    const userId = userCheck.recordset[0].Id;

    // Eliminar roles y luego usuario
    await poolMembership.request()
      .input('UserId', sql.NVarChar, userId)
      .query('DELETE FROM AspNetUserRoles WHERE UserId = @UserId');

    await poolMembership.request()
      .input('UserId', sql.NVarChar, userId)
      .query('DELETE FROM AspNetUsers WHERE Id = @UserId');

    return res.status(200).send();
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};
