"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.deleteUser = exports.updateUser = exports.changeUserRole = exports.unlockUser = exports.getLockedOutUsers = exports.getUserById = exports.getAllUsers = exports.logoutUser = exports.loginUser = exports.registerUser = void 0;
const auth_1 = require("../middleware/auth");
const db_1 = require("../config/db");
const passwordHasher_1 = require("../services/passwordHasher");
const mssql_1 = __importDefault(require("mssql"));
const crypto_1 = __importDefault(require("crypto"));
// Helper para enviar errores de validación de membresía en formato RFC 7807 (ProblemDetails)
const sendMembershipValidationError = (res, propertyName, errorMessage, title = 'Error de validación', detail = 'Se encontraron uno o más errores de validación.') => {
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
const registerUser = async (req, res) => {
    const { Email, Password, FirstName, LastName, Cedula } = req.body;
    if (!Email || !Password || !FirstName || !LastName || !Cedula) {
        return sendMembershipValidationError(res, 'General', 'Todos los campos son requeridos');
    }
    try {
        const emailNormalized = Email.toUpperCase();
        // Validar si el email ya existe
        const emailCheck = await db_1.poolMembership.request()
            .input('EmailNormalized', mssql_1.default.NVarChar, emailNormalized)
            .query('SELECT Id FROM AspNetUsers WHERE NormalizedEmail = @EmailNormalized');
        if (emailCheck.recordset.length > 0) {
            return sendMembershipValidationError(res, 'Email', 'El correo ya está registrado', 'Error de registro', 'No se pudo registrar el usuario');
        }
        // Validar si la cédula ya existe
        const cedulaCheck = await db_1.poolMembership.request()
            .input('Cedula', mssql_1.default.NVarChar, Cedula)
            .query('SELECT Id FROM AspNetUsers WHERE Cedula = @Cedula');
        if (cedulaCheck.recordset.length > 0) {
            return sendMembershipValidationError(res, 'Cedula', 'La cédula ya está registrada', 'Error de registro', 'No se pudo registrar el usuario');
        }
        // Crear ID y hashes
        const userId = crypto_1.default.randomUUID();
        const securityStamp = crypto_1.default.randomUUID();
        const concurrencyStamp = crypto_1.default.randomUUID();
        const passwordHash = (0, passwordHasher_1.hashIdentityPassword)(Password);
        // Insertar usuario
        await db_1.poolMembership.request()
            .input('Id', mssql_1.default.NVarChar, userId)
            .input('UserName', mssql_1.default.NVarChar, Email)
            .input('NormalizedUserName', mssql_1.default.NVarChar, emailNormalized)
            .input('Email', mssql_1.default.NVarChar, Email)
            .input('NormalizedEmail', mssql_1.default.NVarChar, emailNormalized)
            .input('PasswordHash', mssql_1.default.NVarChar, passwordHash)
            .input('SecurityStamp', mssql_1.default.NVarChar, securityStamp)
            .input('ConcurrencyStamp', mssql_1.default.NVarChar, concurrencyStamp)
            .input('FirstName', mssql_1.default.NVarChar, FirstName)
            .input('LastName', mssql_1.default.NVarChar, LastName)
            .input('Cedula', mssql_1.default.NVarChar, Cedula)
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
        const roleCheck = await db_1.poolMembership.request()
            .input('RoleName', mssql_1.default.NVarChar, 'Employee')
            .query('SELECT Id FROM AspNetRoles WHERE Name = @RoleName');
        let roleId = '';
        if (roleCheck.recordset.length === 0) {
            roleId = crypto_1.default.randomUUID();
            await db_1.poolMembership.request()
                .input('Id', mssql_1.default.NVarChar, roleId)
                .input('Name', mssql_1.default.NVarChar, 'Employee')
                .input('NormalizedName', mssql_1.default.NVarChar, 'EMPLOYEE')
                .input('ConcurrencyStamp', mssql_1.default.NVarChar, crypto_1.default.randomUUID())
                .query('INSERT INTO AspNetRoles (Id, Name, NormalizedName, ConcurrencyStamp) VALUES (@Id, @Name, @NormalizedName, @ConcurrencyStamp)');
        }
        else {
            roleId = roleCheck.recordset[0].Id;
        }
        // Asignar rol
        await db_1.poolMembership.request()
            .input('UserId', mssql_1.default.NVarChar, userId)
            .input('RoleId', mssql_1.default.NVarChar, roleId)
            .query('INSERT INTO AspNetUserRoles (UserId, RoleId) VALUES (@UserId, @RoleId)');
        return res.status(200).json({ message: 'Usuario registrado exitosamente' });
    }
    catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Error interno del servidor' });
    }
};
exports.registerUser = registerUser;
// ==========================================
// 2. LOGIN DE USUARIOS ADMINISTRATIVOS
// ==========================================
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const JWT_SECRET = process.env.JWT_SECRET || 'KeyMustBeAtLeast32CharactersLong';
const JWT_ISSUER = process.env.JWT_ISSUER || 'NorthWindSales';
const JWT_AUDIENCE = process.env.JWT_AUDIENCE || 'NorthWindSalesClient';
const JWT_EXPIRE_IN_MINUTES = parseInt(process.env.JWT_EXPIRE_IN_MINUTES || '1440', 10);
const loginUser = async (req, res) => {
    const { Email, Password } = req.body;
    if (!Email || !Password) {
        return sendMembershipValidationError(res, 'Email', 'El correo y la contraseña son requeridos');
    }
    try {
        const emailNormalized = Email.toUpperCase();
        // Obtener usuario
        const userResult = await db_1.poolMembership.request()
            .input('EmailNormalized', mssql_1.default.NVarChar, emailNormalized)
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
        const isValid = (0, passwordHasher_1.verifyIdentityPassword)(Password, user.PasswordHash);
        if (!isValid) {
            const newFailedCount = (user.AccessFailedCount || 0) + 1;
            let lockoutEnd = null;
            // Si excede 5 intentos, bloquear por 5 minutos
            if (newFailedCount >= 5) {
                lockoutEnd = new Date(Date.now() + 5 * 60 * 1000);
            }
            await db_1.poolMembership.request()
                .input('Id', mssql_1.default.NVarChar, user.Id)
                .input('AccessFailedCount', mssql_1.default.Int, newFailedCount)
                .input('LockoutEnd', mssql_1.default.DateTimeOffset, lockoutEnd)
                .query('UPDATE AspNetUsers SET AccessFailedCount = @AccessFailedCount, LockoutEnd = @LockoutEnd WHERE Id = @Id');
            if (lockoutEnd) {
                return sendMembershipValidationError(res, 'Email', 'Su cuenta ha sido bloqueada debido a múltiples intentos fallidos de inicio de sesión. Por favor, contacte a un administrador para desbloquear su cuenta.', 'Error de inicio de sesión.', 'El correo o la contraseña son incorrectos.');
            }
            else {
                return sendMembershipValidationError(res, 'Password', 'Las credenciales de usuario proporcionadas son incorrectas.', 'Error de inicio de sesión.', 'El correo o la contraseña son incorrectos.');
            }
        }
        // Login exitoso, resetear intentos fallidos
        await db_1.poolMembership.request()
            .input('Id', mssql_1.default.NVarChar, user.Id)
            .query('UPDATE AspNetUsers SET AccessFailedCount = 0, LockoutEnd = NULL WHERE Id = @Id');
        // Obtener roles
        const rolesResult = await db_1.poolMembership.request()
            .input('UserId', mssql_1.default.NVarChar, user.Id)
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
        const token = jsonwebtoken_1.default.sign(payload, JWT_SECRET, {
            issuer: JWT_ISSUER,
            audience: JWT_AUDIENCE,
            expiresIn: `${JWT_EXPIRE_IN_MINUTES}m`
        });
        return res.status(200).json({ AccessToken: token });
    }
    catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Error interno del servidor' });
    }
};
exports.loginUser = loginUser;
// ==========================================
// 3. LOGOUT (INVALIDACIÓN DE TOKEN)
// ==========================================
const logoutUser = async (req, res) => {
    const authHeader = req.headers.authorization;
    if (authHeader) {
        const token = authHeader.split(' ')[1];
        if (token) {
            auth_1.tokenBlacklist.add(token);
        }
    }
    return res.status(200).send();
};
exports.logoutUser = logoutUser;
// ==========================================
// 4. OBTENER TODOS LOS USUARIOS (PAGINADO Y FILTRADO)
// ==========================================
const getAllUsers = async (req, res) => {
    const pageNumber = parseInt(req.query.pageNumber || '1', 10);
    const pageSize = parseInt(req.query.pageSize || '10', 10);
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
        }
        else if (userRole === 'SuperUser') {
            // Ve todos excepto otros SuperUsers
            queryFilter = `
        WHERE Id NOT IN (
          SELECT UserId FROM AspNetUserRoles ur 
          JOIN AspNetRoles r ON ur.RoleId = r.Id 
          WHERE r.Name = 'SuperUser'
        )
      `;
        }
        else {
            return res.status(403).json({ error: 'No autorizado' });
        }
        // Contar total
        const countResult = await db_1.poolMembership.request()
            .query(`SELECT COUNT(*) as total FROM AspNetUsers ${queryFilter}`);
        const totalCount = countResult.recordset[0].total;
        // Obtener registros paginados
        const offset = (pageNumber - 1) * pageSize;
        const usersResult = await db_1.poolMembership.request()
            .input('Offset', mssql_1.default.Int, offset)
            .input('PageSize', mssql_1.default.Int, pageSize)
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
            const rResult = await db_1.poolMembership.request()
                .input('UserId', mssql_1.default.NVarChar, u.Id)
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
    }
    catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Error interno del servidor' });
    }
};
exports.getAllUsers = getAllUsers;
// ==========================================
// 5. OBTENER USUARIO POR ID
// ==========================================
const getUserById = async (req, res) => {
    const { userId } = req.params;
    try {
        const userResult = await db_1.poolMembership.request()
            .input('UserId', mssql_1.default.NVarChar, userId)
            .query('SELECT Id, Email, FirstName, LastName, Cedula, AccessFailedCount, LockoutEnd FROM AspNetUsers WHERE Id = @UserId');
        if (userResult.recordset.length === 0) {
            return res.status(404).json({ error: 'Usuario no encontrado' });
        }
        const u = userResult.recordset[0];
        const rResult = await db_1.poolMembership.request()
            .input('UserId', mssql_1.default.NVarChar, u.Id)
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
    }
    catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Error interno del servidor' });
    }
};
exports.getUserById = getUserById;
// ==========================================
// 6. OBTENER USUARIOS BLOQUEADOS
// ==========================================
const getLockedOutUsers = async (req, res) => {
    const pageNumber = parseInt(req.query.pageNumber || '1', 10);
    const pageSize = parseInt(req.query.pageSize || '10', 10);
    try {
        const countResult = await db_1.poolMembership.request()
            .query("SELECT COUNT(*) as total FROM AspNetUsers WHERE LockoutEnd IS NOT NULL AND LockoutEnd > GETUTCDATE()");
        const totalCount = countResult.recordset[0].total;
        const offset = (pageNumber - 1) * pageSize;
        const usersResult = await db_1.poolMembership.request()
            .input('Offset', mssql_1.default.Int, offset)
            .input('PageSize', mssql_1.default.Int, pageSize)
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
            const rResult = await db_1.poolMembership.request()
                .input('UserId', mssql_1.default.NVarChar, u.Id)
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
    }
    catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Error interno del servidor' });
    }
};
exports.getLockedOutUsers = getLockedOutUsers;
// ==========================================
// 7. DESBLOQUEAR USUARIO
// ==========================================
const unlockUser = async (req, res) => {
    const { Email } = req.body;
    if (!Email) {
        return sendMembershipValidationError(res, 'Email', 'El correo electrónico es requerido');
    }
    try {
        const userResult = await db_1.poolMembership.request()
            .input('Email', mssql_1.default.NVarChar, Email)
            .query('SELECT Id FROM AspNetUsers WHERE Email = @Email');
        if (userResult.recordset.length === 0) {
            return sendMembershipValidationError(res, 'Email', 'Usuario no encontrado');
        }
        const userId = userResult.recordset[0].Id;
        await db_1.poolMembership.request()
            .input('Id', mssql_1.default.NVarChar, userId)
            .query('UPDATE AspNetUsers SET LockoutEnd = NULL, AccessFailedCount = 0 WHERE Id = @Id');
        return res.status(200).send();
    }
    catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Error interno del servidor' });
    }
};
exports.unlockUser = unlockUser;
// ==========================================
// 8. CAMBIAR ROL DE USUARIO
// ==========================================
const changeUserRole = async (req, res) => {
    const { Email, NewRole } = req.body;
    if (!Email || !NewRole) {
        return sendMembershipValidationError(res, 'Email', 'El correo y el nuevo rol son requeridos');
    }
    const validRoles = ['SuperUser', 'Administrator', 'Employee'];
    if (!validRoles.includes(NewRole)) {
        return sendMembershipValidationError(res, 'Role', 'Rol inválido');
    }
    try {
        const userResult = await db_1.poolMembership.request()
            .input('Email', mssql_1.default.NVarChar, Email)
            .query('SELECT Id FROM AspNetUsers WHERE Email = @Email');
        if (userResult.recordset.length === 0) {
            return sendMembershipValidationError(res, 'Email', 'Usuario no encontrado');
        }
        const userId = userResult.recordset[0].Id;
        if (Email === 'superuser@northwind.com' || Email === 'admin@gmail.com') {
            return sendMembershipValidationError(res, 'Role', 'No se puede cambiar el rol del administrador principal');
        }
        // Buscar el ID del nuevo rol
        const roleResult = await db_1.poolMembership.request()
            .input('RoleName', mssql_1.default.NVarChar, NewRole)
            .query('SELECT Id FROM AspNetRoles WHERE Name = @RoleName');
        if (roleResult.recordset.length === 0) {
            return sendMembershipValidationError(res, 'Role', 'El rol destino no existe en el sistema');
        }
        const roleId = roleResult.recordset[0].Id;
        // Eliminar mapeos de roles anteriores
        await db_1.poolMembership.request()
            .input('UserId', mssql_1.default.NVarChar, userId)
            .query('DELETE FROM AspNetUserRoles WHERE UserId = @UserId');
        // Insertar nuevo rol
        await db_1.poolMembership.request()
            .input('UserId', mssql_1.default.NVarChar, userId)
            .input('RoleId', mssql_1.default.NVarChar, roleId)
            .query('INSERT INTO AspNetUserRoles (UserId, RoleId) VALUES (@UserId, @RoleId)');
        return res.status(200).send();
    }
    catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Error interno del servidor' });
    }
};
exports.changeUserRole = changeUserRole;
// ==========================================
// 9. ACTUALIZAR DATOS DE USUARIO (CON PERMISOS)
// ==========================================
const multer_1 = __importDefault(require("multer"));
const upload = (0, multer_1.default)();
exports.updateUser = [
    upload.single('profilePicture'), // Procesa mulpart/form-data
    async (req, res) => {
        const { email, currentEmail, firstName, lastName, cedula, newPassword } = req.body;
        const adminEmail = req.user?.email || '';
        const adminRoles = req.user?.roles || [];
        if (!email || !currentEmail || !firstName || !lastName || !cedula) {
            return sendMembershipValidationError(res, 'General', 'Todos los campos básicos son requeridos');
        }
        try {
            // Buscar usuario original
            const userResult = await db_1.poolMembership.request()
                .input('CurrentEmail', mssql_1.default.NVarChar, currentEmail)
                .query('SELECT * FROM AspNetUsers WHERE Email = @CurrentEmail');
            if (userResult.recordset.length === 0) {
                return sendMembershipValidationError(res, 'CurrentEmail', `Usuario con el correo ${currentEmail} no encontrado.`);
            }
            const userToUpdate = userResult.recordset[0];
            // Validar si cambia correo y que esté libre
            if (email !== currentEmail) {
                const emailOwner = await db_1.poolMembership.request()
                    .input('Email', mssql_1.default.NVarChar, email)
                    .query('SELECT Id FROM AspNetUsers WHERE Email = @Email');
                if (emailOwner.recordset.length > 0) {
                    return sendMembershipValidationError(res, 'Email', `El correo ${email} ya está en uso`);
                }
            }
            // Validar cédula libre (excluyendo al usuario actual)
            const cedulaOwner = await db_1.poolMembership.request()
                .input('Cedula', mssql_1.default.NVarChar, cedula)
                .input('UserId', mssql_1.default.NVarChar, userToUpdate.Id)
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
                    const targetRolesResult = await db_1.poolMembership.request()
                        .input('UserId', mssql_1.default.NVarChar, userToUpdate.Id)
                        .query('SELECT r.Name FROM AspNetRoles r JOIN AspNetUserRoles ur ON r.Id = ur.RoleId WHERE ur.UserId = @UserId');
                    const targetRoles = targetRolesResult.recordset.map((r) => r.Name);
                    if (!targetRoles.includes('Employee')) {
                        return sendMembershipValidationError(res, 'Authorization', 'Los administradores solo pueden modificar empleados');
                    }
                }
            }
            // Actualizar datos básicos
            const emailNormalized = email.toUpperCase();
            await db_1.poolMembership.request()
                .input('Id', mssql_1.default.NVarChar, userToUpdate.Id)
                .input('Email', mssql_1.default.NVarChar, email)
                .input('EmailNormalized', mssql_1.default.NVarChar, emailNormalized)
                .input('FirstName', mssql_1.default.NVarChar, firstName)
                .input('LastName', mssql_1.default.NVarChar, lastName)
                .input('Cedula', mssql_1.default.NVarChar, cedula)
                .query(`
          UPDATE AspNetUsers 
          SET Email = @Email, NormalizedEmail = @EmailNormalized, UserName = @Email, 
              NormalizedUserName = @EmailNormalized, FirstName = @FirstName, 
              LastName = @LastName, Cedula = @Cedula 
          WHERE Id = @Id
        `);
            // Si viene contraseña nueva, hashearla y actualizarla
            if (newPassword && newPassword.trim().length > 0) {
                const passwordHash = (0, passwordHasher_1.hashIdentityPassword)(newPassword);
                await db_1.poolMembership.request()
                    .input('Id', mssql_1.default.NVarChar, userToUpdate.Id)
                    .input('PasswordHash', mssql_1.default.NVarChar, passwordHash)
                    .query('UPDATE AspNetUsers SET PasswordHash = @PasswordHash WHERE Id = @Id');
            }
            return res.status(200).send();
        }
        catch (err) {
            console.error(err);
            return res.status(500).json({ error: 'Error interno del servidor' });
        }
    }
];
// ==========================================
// 10. ELIMINAR USUARIO
// ==========================================
const deleteUser = async (req, res) => {
    const email = req.query.email || req.body.email;
    if (!email) {
        return sendMembershipValidationError(res, 'Email', 'El correo es requerido');
    }
    try {
        const userCheck = await db_1.poolMembership.request()
            .input('Email', mssql_1.default.NVarChar, email)
            .query('SELECT Id FROM AspNetUsers WHERE Email = @Email');
        if (userCheck.recordset.length === 0) {
            return sendMembershipValidationError(res, 'Email', 'Usuario no encontrado');
        }
        const userId = userCheck.recordset[0].Id;
        // Eliminar roles y luego usuario
        await db_1.poolMembership.request()
            .input('UserId', mssql_1.default.NVarChar, userId)
            .query('DELETE FROM AspNetUserRoles WHERE UserId = @UserId');
        await db_1.poolMembership.request()
            .input('UserId', mssql_1.default.NVarChar, userId)
            .query('DELETE FROM AspNetUsers WHERE Id = @UserId');
        return res.status(200).send();
    }
    catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Error interno del servidor' });
    }
};
exports.deleteUser = deleteUser;
