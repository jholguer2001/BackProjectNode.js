import { Response } from 'express';
import { AuthenticatedRequest } from '../middleware/auth';
import { poolSales } from '../config/db';
import { hashCustomerPassword, verifyCustomerPassword } from '../services/passwordHasher';
import sql from 'mssql';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';

const JWT_SECRET = process.env.JWT_SECRET || 'KeyMustBeAtLeast32CharactersLong';
const JWT_ISSUER = process.env.JWT_ISSUER || 'NorthWindSales';
const JWT_AUDIENCE = process.env.JWT_AUDIENCE || 'NorthWindSalesClient';
const JWT_EXPIRE_IN_MINUTES = parseInt(process.env.JWT_EXPIRE_IN_MINUTES || '1440', 10);

// Helper para enviar errores de validación de negocio (ProblemDetails)
const sendSalesValidationError = (
  res: Response, 
  propertyName: string, 
  errorMessage: string,
  title = 'Error en los datos de entrada.',
  detail = 'Se encontraron uno o más errores de validación de datos.'
) => {
  return res.status(400).json({
    status: 400,
    type: 'https://datatracker.ietf.org/doc/html/rfc7321#section-6.5.1',
    title,
    detail,
    instance: 'ProblemDetails/ValidationException',
    errors: [
      {
        propertyName,
        errorMessage
      }
    ]
  });
};

// ==========================================
// 1. REGISTRO DE CLIENTES (PÚBLICO)
// ==========================================
export const registerCustomer = async (req: AuthenticatedRequest, res: Response) => {
  const { Name, Email, Password, Cedula, Address, Phone, BirthDate, ProfilePictureBase64 } = req.body;

  if (!Name || !Email || !Password || !Cedula) {
    return sendSalesValidationError(res, 'General', 'Los campos requeridos están incompletos');
  }

  try {
    // Validar Email
    const emailCheck = await poolSales.request()
      .input('Email', sql.NVarChar, Email)
      .query('SELECT Id FROM Customers WHERE Email = @Email');

    if (emailCheck.recordset.length > 0) {
      return sendSalesValidationError(res, 'Email', 'El correo electrónico ya está registrado');
    }

    // Validar Cédula
    const cedulaCheck = await poolSales.request()
      .input('Cedula', sql.NVarChar, Cedula)
      .query('SELECT Id FROM Customers WHERE Cedula = @Cedula');

    if (cedulaCheck.recordset.length > 0) {
      return sendSalesValidationError(res, 'Cedula', 'La cédula ya está registrada');
    }

    const customerId = crypto.randomUUID();
    const hashedPassword = hashCustomerPassword(Password);

    let picBytes: Buffer | null = null;
    if (ProfilePictureBase64) {
      const base64Clean = ProfilePictureBase64.includes(',') 
        ? ProfilePictureBase64.split(',')[1] 
        : ProfilePictureBase64;
      picBytes = Buffer.from(base64Clean, 'base64');
    }

    await poolSales.request()
      .input('Id', sql.NVarChar, customerId)
      .input('Name', sql.NVarChar, Name)
      .input('CurrentBalance', sql.Decimal(18, 2), 0.0)
      .input('Email', sql.NVarChar, Email)
      .input('Cedula', sql.NVarChar, Cedula)
      .input('HashedPassword', sql.NVarChar, hashedPassword)
      .input('ProfilePicture', sql.VarBinary, picBytes)
      .input('Address', sql.NVarChar, Address || null)
      .input('Phone', sql.NVarChar, Phone || null)
      .input('BirthDate', sql.DateTime, BirthDate ? new Date(BirthDate) : null)
      .query(`
        INSERT INTO Customers (Id, Name, CurrentBalance, Email, Cedula, HashedPassword, ProfilePicture, Address, Phone, BirthDate)
        VALUES (@Id, @Name, @CurrentBalance, @Email, @Cedula, @HashedPassword, @ProfilePicture, @Address, @Phone, @BirthDate)
      `);

    return res.status(200).json({
      message: 'Cliente registrado exitosamente',
      id: customerId
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};

// ==========================================
// 2. LOGIN DE CLIENTES (PÚBLICO)
// ==========================================
export const loginCustomer = async (req: AuthenticatedRequest, res: Response) => {
  const { Email, Password } = req.body;

  if (!Email || !Password) {
    return res.status(400).json({ error: 'El correo y la contraseña son requeridos' });
  }

  try {
    const result = await poolSales.request()
      .input('Email', sql.NVarChar, Email)
      .query('SELECT * FROM Customers WHERE Email = @Email');

    if (result.recordset.length === 0) {
      return res.status(401).json({ error: 'Las credenciales proporcionadas son incorrectas' });
    }

    const customer = result.recordset[0];
    const isValid = verifyCustomerPassword(Password, customer.HashedPassword);

    if (!isValid) {
      return res.status(401).json({ error: 'Las credenciales proporcionadas son incorrectas' });
    }

    // Generar Token JWT
    const payload = {
      sub: customer.Id,
      'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier': customer.Id,
      email: customer.Email,
      Name: customer.Name,
      'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name': customer.Name,
      role: 'Customer',
      'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/role': 'Customer'
    };

    const token = jwt.sign(payload, JWT_SECRET, {
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      expiresIn: `${JWT_EXPIRE_IN_MINUTES}m`
    });

    // LoginResponseDto
    return res.status(200).json({
      Token: token,
      CustomerId: customer.Id,
      Name: customer.Name
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};

// ==========================================
// 3. CREAR CLIENTE (ADMINISTRATIVO)
// ==========================================
export const createCustomer = async (req: AuthenticatedRequest, res: Response) => {
  const { Name, Email, Password, Cedula, Address, Phone, BirthDate, ProfilePictureBase64 } = req.body;

  if (!Name || !Email || !Password || !Cedula) {
    return sendSalesValidationError(res, 'General', 'Campos obligatorios incompletos');
  }

  try {
    const customerId = crypto.randomUUID();
    const hashedPassword = hashCustomerPassword(Password);

    let picBytes: Buffer | null = null;
    if (ProfilePictureBase64) {
      const base64Clean = ProfilePictureBase64.includes(',') 
        ? ProfilePictureBase64.split(',')[1] 
        : ProfilePictureBase64;
      picBytes = Buffer.from(base64Clean, 'base64');
    }

    await poolSales.request()
      .input('Id', sql.NVarChar, customerId)
      .input('Name', sql.NVarChar, Name)
      .input('CurrentBalance', sql.Decimal(18, 2), 0.0)
      .input('Email', sql.NVarChar, Email)
      .input('Cedula', sql.NVarChar, Cedula)
      .input('HashedPassword', sql.NVarChar, hashedPassword)
      .input('ProfilePicture', sql.VarBinary, picBytes)
      .input('Address', sql.NVarChar, Address || null)
      .input('Phone', sql.NVarChar, Phone || null)
      .input('BirthDate', sql.DateTime, BirthDate ? new Date(BirthDate) : null)
      .query(`
        INSERT INTO Customers (Id, Name, CurrentBalance, Email, Cedula, HashedPassword, ProfilePicture, Address, Phone, BirthDate)
        VALUES (@Id, @Name, @CurrentBalance, @Email, @Cedula, @HashedPassword, @ProfilePicture, @Address, @Phone, @BirthDate)
      `);

    return res.status(200).json({ id: customerId });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};

// ==========================================
// 4. ACTUALIZAR CLIENTE
// ==========================================
export const updateCustomer = async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const { Id, Name, Email, Cedula, Address, Phone, BirthDate, Password, ProfilePictureBase64 } = req.body;

  if (id !== Id) {
    return res.status(400).json({ error: 'El Id de la URL no coincide con el cuerpo.' });
  }

  // Si no es administrador, verificar que edita su propio perfil
  const isAdmin = req.user?.roles.includes('SuperUser') || req.user?.roles.includes('Administrator');
  if (!isAdmin && req.user?.id !== id) {
    return res.status(403).json({ error: 'No autorizado para modificar este perfil' });
  }

  try {
    // Buscar si existe
    const customerCheck = await poolSales.request()
      .input('Id', sql.NVarChar, id)
      .query('SELECT HashedPassword FROM Customers WHERE Id = @Id');

    if (customerCheck.recordset.length === 0) {
      return res.status(404).json({ error: 'Cliente no encontrado' });
    }

    // Preparar campos opcionales
    let hashedPasswordUpdate = '';
    if (Password && Password.trim().length > 0) {
      const hp = hashCustomerPassword(Password);
      hashedPasswordUpdate = ', HashedPassword = @HashedPassword';
      req.body.hashedPasswordValue = hp;
    }

    let picUpdate = '';
    let picBytes: Buffer | null = null;
    if (ProfilePictureBase64) {
      const base64Clean = ProfilePictureBase64.includes(',') 
        ? ProfilePictureBase64.split(',')[1] 
        : ProfilePictureBase64;
      picBytes = Buffer.from(base64Clean, 'base64');
      picUpdate = ', ProfilePicture = @ProfilePicture';
    }

    const request = poolSales.request()
      .input('Id', sql.NVarChar, id)
      .input('Name', sql.NVarChar, Name)
      .input('Email', sql.NVarChar, Email)
      .input('Cedula', sql.NVarChar, Cedula)
      .input('Address', sql.NVarChar, Address || null)
      .input('Phone', sql.NVarChar, Phone || null)
      .input('BirthDate', sql.DateTime, BirthDate ? new Date(BirthDate) : null);

    if (hashedPasswordUpdate) {
      request.input('HashedPassword', sql.NVarChar, req.body.hashedPasswordValue);
    }
    if (picUpdate) {
      request.input('ProfilePicture', sql.VarBinary, picBytes);
    }

    await request.query(`
      UPDATE Customers
      SET Name = @Name, Email = @Email, Cedula = @Cedula, Address = @Address, 
          Phone = @Phone, BirthDate = @BirthDate ${hashedPasswordUpdate} ${picUpdate}
      WHERE Id = @Id
    `);

    return res.status(200).json({
      id: id,
      message: 'Perfil actualizado exitosamente'
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};

// ==========================================
// 5. ELIMINAR CLIENTE
// ==========================================
export const deleteCustomer = async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;

  try {
    const checkResult = await poolSales.request()
      .input('Id', sql.NVarChar, id)
      .query('SELECT Id FROM Customers WHERE Id = @Id');

    if (checkResult.recordset.length === 0) {
      return res.status(404).json({ error: 'Cliente no encontrado' });
    }

    await poolSales.request()
      .input('Id', sql.NVarChar, id)
      .query('DELETE FROM Customers WHERE Id = @Id');

    return res.status(200).json({ id: id });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};

// ==========================================
// 6. OBTENER LISTADO PAGINADO DE CLIENTES
// ==========================================
export const getCustomersPaged = async (req: AuthenticatedRequest, res: Response) => {
  const pageNumber = parseInt(req.query.pageNumber as string || '1', 10);
  const pageSize = parseInt(req.query.pageSize as string || '10', 10);
  const searchTerm = req.query.searchTerm as string || '';
  const searchField = req.query.searchField as string || 'name';
  const orderDescending = req.query.orderDescending === 'true';

  try {
    let filter = '';
    if (searchTerm) {
      const termLower = searchTerm.toLowerCase();
      if (searchField.toLowerCase() === 'id') {
        filter = "WHERE LOWER(Id) LIKE @SearchTerm + '%'";
      } else if (searchField.toLowerCase() === 'cedula') {
        filter = "WHERE Cedula LIKE @SearchTerm + '%'";
      } else if (searchField.toLowerCase() === 'email') {
        filter = "WHERE LOWER(Email) LIKE @SearchTerm + '%'";
      } else {
        filter = "WHERE LOWER(Name) LIKE @SearchTerm + '%'";
      }
    }

    // Contar total
    const countRequest = poolSales.request();
    if (searchTerm) countRequest.input('SearchTerm', sql.NVarChar, searchTerm.toLowerCase());
    const countResult = await countRequest.query(`SELECT COUNT(*) as total FROM Customers ${filter}`);
    const totalRecords = countResult.recordset[0].total;

    // Obtener paginados
    const offset = (pageNumber - 1) * pageSize;
    const orderDir = orderDescending ? 'DESC' : 'ASC';

    const pagedRequest = poolSales.request()
      .input('Offset', sql.Int, offset)
      .input('PageSize', sql.Int, pageSize);
    if (searchTerm) pagedRequest.input('SearchTerm', sql.NVarChar, searchTerm.toLowerCase());

    const result = await pagedRequest.query(`
      SELECT Id, Name, CurrentBalance, Email, Cedula, ProfilePicture
      FROM Customers
      ${filter}
      ORDER BY Id ${orderDir}
      OFFSET @Offset ROWS
      FETCH NEXT @PageSize ROWS ONLY
    `);

    const customers = result.recordset.map((c) => ({
      Id: c.Id,
      Name: c.Name,
      CurrentBalance: c.CurrentBalance,
      Email: c.Email,
      Cedula: c.Cedula,
      ProfilePictureBase64: c.ProfilePicture ? c.ProfilePicture.toString('base64') : null
    }));

    // Retorna CustomerPagedResultDto
    return res.status(200).json({
      customers: customers,
      totalRecords: totalRecords
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};

// ==========================================
// 7. OBTENER DETALLE DE CLIENTE POR ID
// ==========================================
export const getCustomerById = async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;

  try {
    const result = await poolSales.request()
      .input('Id', sql.NVarChar, id)
      .query('SELECT Id, Name, CurrentBalance, Email, Cedula, ProfilePicture, Address, Phone, BirthDate FROM Customers WHERE Id = @Id');

    if (result.recordset.length === 0) {
      return res.status(404).json({ error: `Cliente con Id ${id} no encontrado` });
    }

    const c = result.recordset[0];
    return res.status(200).json({
      id: c.Id,
      name: c.Name,
      currentBalance: c.CurrentBalance,
      email: c.Email,
      cedula: c.Cedula,
      profilePictureBase64: c.ProfilePicture ? c.ProfilePicture.toString('base64') : null,
      address: c.Address,
      phone: c.Phone,
      birthDate: c.BirthDate
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};

// ==========================================
// 8. OBTENER DETALLE POR CÉDULA
// ==========================================
export const getCustomerByCedula = async (req: AuthenticatedRequest, res: Response) => {
  const { cedula } = req.params;

  try {
    const result = await poolSales.request()
      .input('Cedula', sql.NVarChar, cedula)
      .query('SELECT Id, Name, CurrentBalance, Email, Cedula, Address, Phone, BirthDate FROM Customers WHERE Cedula = @Cedula');

    if (result.recordset.length === 0) {
      return res.status(404).send(); // El frontend sabe que la cédula está libre si recibe 404
    }

    const c = result.recordset[0];
    return res.status(200).json({
      id: c.Id,
      name: c.Name,
      currentBalance: c.CurrentBalance,
      email: c.Email,
      cedula: c.Cedula,
      address: c.Address,
      phone: c.Phone,
      birthDate: c.BirthDate
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};

// ==========================================
// 9. OBTENER DETALLE POR EMAIL
// ==========================================
export const getCustomerByEmail = async (req: AuthenticatedRequest, res: Response) => {
  const { email } = req.params;

  try {
    const result = await poolSales.request()
      .input('Email', sql.NVarChar, email)
      .query('SELECT Id, Name, CurrentBalance, Email, Cedula, Address, Phone, BirthDate FROM Customers WHERE Email = @Email');

    if (result.recordset.length === 0) {
      return res.status(404).send();
    }

    const c = result.recordset[0];
    return res.status(200).json({
      id: c.Id,
      name: c.Name,
      currentBalance: c.CurrentBalance,
      email: c.Email,
      cedula: c.Cedula,
      address: c.Address,
      phone: c.Phone,
      birthDate: c.BirthDate
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};
