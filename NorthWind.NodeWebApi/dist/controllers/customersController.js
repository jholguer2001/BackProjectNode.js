"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getCustomerByEmail = exports.getCustomerByCedula = exports.getCustomerById = exports.getCustomersPaged = exports.deleteCustomer = exports.updateCustomer = exports.createCustomer = exports.loginCustomer = exports.registerCustomer = void 0;
const db_1 = require("../config/db");
const passwordHasher_1 = require("../services/passwordHasher");
const mssql_1 = __importDefault(require("mssql"));
const crypto_1 = __importDefault(require("crypto"));
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const JWT_SECRET = process.env.JWT_SECRET || 'KeyMustBeAtLeast32CharactersLong';
const JWT_ISSUER = process.env.JWT_ISSUER || 'NorthWindSales';
const JWT_AUDIENCE = process.env.JWT_AUDIENCE || 'NorthWindSalesClient';
const JWT_EXPIRE_IN_MINUTES = parseInt(process.env.JWT_EXPIRE_IN_MINUTES || '1440', 10);
// Helper para enviar errores de validación de negocio (ProblemDetails)
const sendSalesValidationError = (res, propertyName, errorMessage, title = 'Error en los datos de entrada.', detail = 'Se encontraron uno o más errores de validación de datos.') => {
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
const registerCustomer = async (req, res) => {
    const { Name, Email, Password, Cedula, Address, Phone, BirthDate, ProfilePictureBase64 } = req.body;
    if (!Name || !Email || !Password || !Cedula) {
        return sendSalesValidationError(res, 'General', 'Los campos requeridos están incompletos');
    }
    try {
        // Validar Email
        const emailCheck = await db_1.poolSales.request()
            .input('Email', mssql_1.default.NVarChar, Email)
            .query('SELECT Id FROM Customers WHERE Email = @Email');
        if (emailCheck.recordset.length > 0) {
            return sendSalesValidationError(res, 'Email', 'El correo electrónico ya está registrado');
        }
        // Validar Cédula
        const cedulaCheck = await db_1.poolSales.request()
            .input('Cedula', mssql_1.default.NVarChar, Cedula)
            .query('SELECT Id FROM Customers WHERE Cedula = @Cedula');
        if (cedulaCheck.recordset.length > 0) {
            return sendSalesValidationError(res, 'Cedula', 'La cédula ya está registrada');
        }
        const customerId = crypto_1.default.randomUUID();
        const hashedPassword = (0, passwordHasher_1.hashCustomerPassword)(Password);
        let picBytes = null;
        if (ProfilePictureBase64) {
            const base64Clean = ProfilePictureBase64.includes(',')
                ? ProfilePictureBase64.split(',')[1]
                : ProfilePictureBase64;
            picBytes = Buffer.from(base64Clean, 'base64');
        }
        await db_1.poolSales.request()
            .input('Id', mssql_1.default.NVarChar, customerId)
            .input('Name', mssql_1.default.NVarChar, Name)
            .input('CurrentBalance', mssql_1.default.Decimal(18, 2), 0.0)
            .input('Email', mssql_1.default.NVarChar, Email)
            .input('Cedula', mssql_1.default.NVarChar, Cedula)
            .input('HashedPassword', mssql_1.default.NVarChar, hashedPassword)
            .input('ProfilePicture', mssql_1.default.VarBinary, picBytes)
            .input('Address', mssql_1.default.NVarChar, Address || null)
            .input('Phone', mssql_1.default.NVarChar, Phone || null)
            .input('BirthDate', mssql_1.default.DateTime, BirthDate ? new Date(BirthDate) : null)
            .query(`
        INSERT INTO Customers (Id, Name, CurrentBalance, Email, Cedula, HashedPassword, ProfilePicture, Address, Phone, BirthDate)
        VALUES (@Id, @Name, @CurrentBalance, @Email, @Cedula, @HashedPassword, @ProfilePicture, @Address, @Phone, @BirthDate)
      `);
        return res.status(200).json({
            message: 'Cliente registrado exitosamente',
            id: customerId
        });
    }
    catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Error interno del servidor' });
    }
};
exports.registerCustomer = registerCustomer;
// ==========================================
// 2. LOGIN DE CLIENTES (PÚBLICO)
// ==========================================
const loginCustomer = async (req, res) => {
    const { Email, Password } = req.body;
    if (!Email || !Password) {
        return res.status(400).json({ error: 'El correo y la contraseña son requeridos' });
    }
    try {
        const result = await db_1.poolSales.request()
            .input('Email', mssql_1.default.NVarChar, Email)
            .query('SELECT * FROM Customers WHERE Email = @Email');
        if (result.recordset.length === 0) {
            return res.status(401).json({ error: 'Las credenciales proporcionadas son incorrectas' });
        }
        const customer = result.recordset[0];
        const isValid = (0, passwordHasher_1.verifyCustomerPassword)(Password, customer.HashedPassword);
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
        const token = jsonwebtoken_1.default.sign(payload, JWT_SECRET, {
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
    }
    catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Error interno del servidor' });
    }
};
exports.loginCustomer = loginCustomer;
// ==========================================
// 3. CREAR CLIENTE (ADMINISTRATIVO)
// ==========================================
const createCustomer = async (req, res) => {
    const { Name, Email, Password, Cedula, Address, Phone, BirthDate, ProfilePictureBase64 } = req.body;
    if (!Name || !Email || !Password || !Cedula) {
        return sendSalesValidationError(res, 'General', 'Campos obligatorios incompletos');
    }
    try {
        const customerId = crypto_1.default.randomUUID();
        const hashedPassword = (0, passwordHasher_1.hashCustomerPassword)(Password);
        let picBytes = null;
        if (ProfilePictureBase64) {
            const base64Clean = ProfilePictureBase64.includes(',')
                ? ProfilePictureBase64.split(',')[1]
                : ProfilePictureBase64;
            picBytes = Buffer.from(base64Clean, 'base64');
        }
        await db_1.poolSales.request()
            .input('Id', mssql_1.default.NVarChar, customerId)
            .input('Name', mssql_1.default.NVarChar, Name)
            .input('CurrentBalance', mssql_1.default.Decimal(18, 2), 0.0)
            .input('Email', mssql_1.default.NVarChar, Email)
            .input('Cedula', mssql_1.default.NVarChar, Cedula)
            .input('HashedPassword', mssql_1.default.NVarChar, hashedPassword)
            .input('ProfilePicture', mssql_1.default.VarBinary, picBytes)
            .input('Address', mssql_1.default.NVarChar, Address || null)
            .input('Phone', mssql_1.default.NVarChar, Phone || null)
            .input('BirthDate', mssql_1.default.DateTime, BirthDate ? new Date(BirthDate) : null)
            .query(`
        INSERT INTO Customers (Id, Name, CurrentBalance, Email, Cedula, HashedPassword, ProfilePicture, Address, Phone, BirthDate)
        VALUES (@Id, @Name, @CurrentBalance, @Email, @Cedula, @HashedPassword, @ProfilePicture, @Address, @Phone, @BirthDate)
      `);
        return res.status(200).json({ id: customerId });
    }
    catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Error interno del servidor' });
    }
};
exports.createCustomer = createCustomer;
// ==========================================
// 4. ACTUALIZAR CLIENTE
// ==========================================
const updateCustomer = async (req, res) => {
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
        const customerCheck = await db_1.poolSales.request()
            .input('Id', mssql_1.default.NVarChar, id)
            .query('SELECT HashedPassword FROM Customers WHERE Id = @Id');
        if (customerCheck.recordset.length === 0) {
            return res.status(404).json({ error: 'Cliente no encontrado' });
        }
        // Preparar campos opcionales
        let hashedPasswordUpdate = '';
        if (Password && Password.trim().length > 0) {
            const hp = (0, passwordHasher_1.hashCustomerPassword)(Password);
            hashedPasswordUpdate = ', HashedPassword = @HashedPassword';
            req.body.hashedPasswordValue = hp;
        }
        let picUpdate = '';
        let picBytes = null;
        if (ProfilePictureBase64) {
            const base64Clean = ProfilePictureBase64.includes(',')
                ? ProfilePictureBase64.split(',')[1]
                : ProfilePictureBase64;
            picBytes = Buffer.from(base64Clean, 'base64');
            picUpdate = ', ProfilePicture = @ProfilePicture';
        }
        const request = db_1.poolSales.request()
            .input('Id', mssql_1.default.NVarChar, id)
            .input('Name', mssql_1.default.NVarChar, Name)
            .input('Email', mssql_1.default.NVarChar, Email)
            .input('Cedula', mssql_1.default.NVarChar, Cedula)
            .input('Address', mssql_1.default.NVarChar, Address || null)
            .input('Phone', mssql_1.default.NVarChar, Phone || null)
            .input('BirthDate', mssql_1.default.DateTime, BirthDate ? new Date(BirthDate) : null);
        if (hashedPasswordUpdate) {
            request.input('HashedPassword', mssql_1.default.NVarChar, req.body.hashedPasswordValue);
        }
        if (picUpdate) {
            request.input('ProfilePicture', mssql_1.default.VarBinary, picBytes);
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
    }
    catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Error interno del servidor' });
    }
};
exports.updateCustomer = updateCustomer;
// ==========================================
// 5. ELIMINAR CLIENTE
// ==========================================
const deleteCustomer = async (req, res) => {
    const { id } = req.params;
    try {
        const checkResult = await db_1.poolSales.request()
            .input('Id', mssql_1.default.NVarChar, id)
            .query('SELECT Id FROM Customers WHERE Id = @Id');
        if (checkResult.recordset.length === 0) {
            return res.status(404).json({ error: 'Cliente no encontrado' });
        }
        await db_1.poolSales.request()
            .input('Id', mssql_1.default.NVarChar, id)
            .query('DELETE FROM Customers WHERE Id = @Id');
        return res.status(200).json({ id: id });
    }
    catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Error interno del servidor' });
    }
};
exports.deleteCustomer = deleteCustomer;
// ==========================================
// 6. OBTENER LISTADO PAGINADO DE CLIENTES
// ==========================================
const getCustomersPaged = async (req, res) => {
    const pageNumber = parseInt(req.query.pageNumber || '1', 10);
    const pageSize = parseInt(req.query.pageSize || '10', 10);
    const searchTerm = req.query.searchTerm || '';
    const searchField = req.query.searchField || 'name';
    const orderDescending = req.query.orderDescending === 'true';
    try {
        let filter = '';
        if (searchTerm) {
            const termLower = searchTerm.toLowerCase();
            if (searchField.toLowerCase() === 'id') {
                filter = "WHERE LOWER(Id) LIKE @SearchTerm + '%'";
            }
            else if (searchField.toLowerCase() === 'cedula') {
                filter = "WHERE Cedula LIKE @SearchTerm + '%'";
            }
            else if (searchField.toLowerCase() === 'email') {
                filter = "WHERE LOWER(Email) LIKE @SearchTerm + '%'";
            }
            else {
                filter = "WHERE LOWER(Name) LIKE @SearchTerm + '%'";
            }
        }
        // Contar total
        const countRequest = db_1.poolSales.request();
        if (searchTerm)
            countRequest.input('SearchTerm', mssql_1.default.NVarChar, searchTerm.toLowerCase());
        const countResult = await countRequest.query(`SELECT COUNT(*) as total FROM Customers ${filter}`);
        const totalRecords = countResult.recordset[0].total;
        // Obtener paginados
        const offset = (pageNumber - 1) * pageSize;
        const orderDir = orderDescending ? 'DESC' : 'ASC';
        const pagedRequest = db_1.poolSales.request()
            .input('Offset', mssql_1.default.Int, offset)
            .input('PageSize', mssql_1.default.Int, pageSize);
        if (searchTerm)
            pagedRequest.input('SearchTerm', mssql_1.default.NVarChar, searchTerm.toLowerCase());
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
    }
    catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Error interno del servidor' });
    }
};
exports.getCustomersPaged = getCustomersPaged;
// ==========================================
// 7. OBTENER DETALLE DE CLIENTE POR ID
// ==========================================
const getCustomerById = async (req, res) => {
    const { id } = req.params;
    try {
        const result = await db_1.poolSales.request()
            .input('Id', mssql_1.default.NVarChar, id)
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
    }
    catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Error interno del servidor' });
    }
};
exports.getCustomerById = getCustomerById;
// ==========================================
// 8. OBTENER DETALLE POR CÉDULA
// ==========================================
const getCustomerByCedula = async (req, res) => {
    const { cedula } = req.params;
    try {
        const result = await db_1.poolSales.request()
            .input('Cedula', mssql_1.default.NVarChar, cedula)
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
    }
    catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Error interno del servidor' });
    }
};
exports.getCustomerByCedula = getCustomerByCedula;
// ==========================================
// 9. OBTENER DETALLE POR EMAIL
// ==========================================
const getCustomerByEmail = async (req, res) => {
    const { email } = req.params;
    try {
        const result = await db_1.poolSales.request()
            .input('Email', mssql_1.default.NVarChar, email)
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
    }
    catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Error interno del servidor' });
    }
};
exports.getCustomerByEmail = getCustomerByEmail;
