"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getServerTime = exports.getLastOrderId = exports.deleteOrder = exports.getOrderById = exports.getOrders = exports.createOrder = void 0;
const db_1 = require("../config/db");
const mssql_1 = __importDefault(require("mssql"));
// Helper para enviar errores de validación de negocio
const sendSalesValidationError = (res, propertyName, errorMessage) => {
    return res.status(400).json({
        status: 400,
        type: 'https://datatracker.ietf.org/doc/html/rfc7321#section-6.5.1',
        title: 'Error en los datos de entrada.',
        detail: 'Se encontraron uno o más errores de validación de datos.',
        instance: 'ProblemDetails/ValidationException',
        errors: [
            {
                propertyName,
                errorMessage
            }
        ]
    });
};
// Helper para auditoría de dominio
const logDomainInfo = async (information, userName) => {
    try {
        if (db_1.poolSales.connected) {
            await db_1.poolSales.request()
                .input('Information', mssql_1.default.NVarChar, information)
                .input('UserName', mssql_1.default.NVarChar, userName)
                .input('CreatedDate', mssql_1.default.DateTime, new Date())
                .query('INSERT INTO DomainLogs (Information, UserName, CreatedDate) VALUES (@Information, @UserName, @CreatedDate)');
        }
    }
    catch (err) {
        console.error('Error writing domain log:', err);
    }
};
// ==========================================
// 1. CREAR ORDEN (CONCURRENCIA Y STOCK LOCK)
// ==========================================
const createOrder = async (req, res) => {
    const { CustomerId, ShipAddress, ShipCity, ShipCountry, ShipPostalCode, Iva, OrderDetails } = req.body;
    if (!CustomerId || !ShipAddress || !ShipCity || !ShipCountry || !ShipPostalCode || !OrderDetails || !Array.isArray(OrderDetails)) {
        return sendSalesValidationError(res, 'General', 'Datos de orden incompletos');
    }
    const isCustomer = req.user?.roles.includes('Customer');
    if (isCustomer && req.user?.id !== CustomerId) {
        return res.status(403).json({ error: 'No autorizado para realizar pedidos a nombre de otro cliente' });
    }
    const currentUserName = req.user?.email || CustomerId || 'Anonimo';
    // Registrar inicio en log de dominio
    await logDomainInfo('Inicio de creación de orden de compra', currentUserName);
    const transaction = new mssql_1.default.Transaction(db_1.poolSales);
    let isTransactionActive = false;
    try {
        await transaction.begin();
        isTransactionActive = true;
        // 1. Bloquear productos y validar stock uno por uno
        for (const detail of OrderDetails) {
            const prodRes = await transaction.request()
                .input('ProductId', mssql_1.default.Int, detail.ProductId)
                .query('SELECT Id, Name, UnitsInStock FROM Products WITH (UPDLOCK, ROWLOCK) WHERE Id = @ProductId');
            if (prodRes.recordset.length === 0) {
                throw new Error(`El producto con ID ${detail.ProductId} no existe.`);
            }
            const product = prodRes.recordset[0];
            if (product.UnitsInStock < detail.Quantity) {
                throw new Error(`Stock insuficiente para el producto '${product.Name}'. Stock actual: ${product.UnitsInStock}, Solicitado: ${detail.Quantity}`);
            }
            // Descontar stock
            const newStock = product.UnitsInStock - detail.Quantity;
            await transaction.request()
                .input('ProductId', mssql_1.default.Int, detail.ProductId)
                .input('NewStock', mssql_1.default.Int, newStock)
                .query('UPDATE Products SET UnitsInStock = @NewStock WHERE Id = @ProductId');
        }
        // 2. Insertar orden de compra (encabezado)
        const orderDate = new Date();
        const shippingType = 3; // Road (default)
        const discountType = 1; // Percentage (default)
        const discount = 10.0;
        const orderRes = await transaction.request()
            .input('CustomerId', mssql_1.default.NVarChar, CustomerId)
            .input('OrderDate', mssql_1.default.DateTime, orderDate)
            .input('ShipAddress', mssql_1.default.NVarChar, ShipAddress)
            .input('ShipCity', mssql_1.default.NVarChar, ShipCity)
            .input('ShipCountry', mssql_1.default.NVarChar, ShipCountry)
            .input('ShipPostalCode', mssql_1.default.NVarChar, ShipPostalCode)
            .input('EmployeeId', mssql_1.default.NVarChar, currentUserName)
            .input('ShippingType', mssql_1.default.Int, shippingType)
            .input('DiscountType', mssql_1.default.Int, discountType)
            .input('Discount', mssql_1.default.Float, discount)
            .input('Iva', mssql_1.default.Decimal(18, 2), Iva || 0.0)
            .query(`
        INSERT INTO Orders (CustomerId, OrderDate, ShipAddress, ShipCity, ShipCountry, ShipPostalCode, EmployeeId, ShippingType, DiscountType, Discount, Iva)
        OUTPUT inserted.Id
        VALUES (@CustomerId, @OrderDate, @ShipAddress, @ShipCity, @ShipCountry, @ShipPostalCode, @EmployeeId, @ShippingType, @DiscountType, @Discount, @Iva)
      `);
        const orderId = orderRes.recordset[0].Id;
        // 3. Insertar detalles de orden
        for (const detail of OrderDetails) {
            await transaction.request()
                .input('OrderId', mssql_1.default.Int, orderId)
                .input('ProductId', mssql_1.default.Int, detail.ProductId)
                .input('Quantity', mssql_1.default.SmallInt, detail.Quantity)
                .input('UnitPrice', mssql_1.default.Decimal(18, 2), detail.UnitPrice)
                .query(`
          INSERT INTO OrderDetails (OrderId, ProductId, Quantity, UnitPrice)
          VALUES (@OrderId, @ProductId, @Quantity, @UnitPrice)
        `);
        }
        await transaction.commit();
        isTransactionActive = false;
        // Registrar log de éxito
        await logDomainInfo(`Orden de compra ${orderId} creada.`, currentUserName);
        res.setHeader('Location', `/api/orders/${orderId}`);
        return res.status(201).json({
            id: orderId,
            message: 'Orden creada exitosamente'
        });
    }
    catch (err) {
        if (isTransactionActive) {
            await transaction.rollback();
        }
        const cancelMsg = `Creación de orden 0 cancelada.. Error: ${err.message}`;
        await logDomainInfo(cancelMsg, currentUserName);
        return sendSalesValidationError(res, 'Stock', err.message);
    }
};
exports.createOrder = createOrder;
// ==========================================
// 2. OBTENER ORDENES PAGINADAS
// ==========================================
const getOrders = async (req, res) => {
    const pageNumber = parseInt(req.query.pageNumber || '1', 10);
    const pageSize = parseInt(req.query.pageSize || '10', 10);
    const orderDescending = req.query.orderDescending === 'true';
    const isCustomer = req.user?.roles.includes('Customer');
    const customerId = isCustomer ? req.user?.id : null;
    try {
        let whereClause = '';
        const request = db_1.poolSales.request();
        if (customerId) {
            whereClause = 'WHERE o.CustomerId = @CustomerId';
            request.input('CustomerId', mssql_1.default.NVarChar, customerId);
        }
        // Contar total
        const countResult = await request.query(`SELECT COUNT(*) as total FROM Orders o ${whereClause}`);
        const totalCount = countResult.recordset[0].total;
        // Obtener paginados
        const offset = (pageNumber - 1) * pageSize;
        const orderDir = orderDescending ? 'DESC' : 'ASC';
        request.input('Offset', mssql_1.default.Int, offset);
        request.input('PageSize', mssql_1.default.Int, pageSize);
        const itemsResult = await request.query(`
      SELECT o.Id, o.CustomerId, c.Name as CustomerName, o.OrderDate,
             COALESCE((SELECT SUM(od.Quantity * od.UnitPrice) FROM OrderDetails od WHERE od.OrderId = o.Id), 0) as TotalAmount,
             COALESCE((SELECT COUNT(*) FROM OrderDetails od WHERE od.OrderId = o.Id), 0) as ItemCount
      FROM Orders o
      JOIN Customers c ON o.CustomerId = c.Id
      ${whereClause}
      ORDER BY o.Id ${orderDir}
      OFFSET @Offset ROWS
      FETCH NEXT @PageSize ROWS ONLY
    `);
        return res.status(200).json({
            Items: itemsResult.recordset,
            PageNumber: pageNumber,
            PageSize: pageSize,
            TotalCount: totalCount
        });
    }
    catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Error interno del servidor' });
    }
};
exports.getOrders = getOrders;
// ==========================================
// 3. OBTENER DETALLE DE ORDEN POR ID
// ==========================================
const getOrderById = async (req, res) => {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) {
        return res.status(400).json({ error: 'ID de orden inválido' });
    }
    try {
        // 1. Buscar orden con nombre de cliente
        const orderResult = await db_1.poolSales.request()
            .input('Id', mssql_1.default.Int, id)
            .query(`
        SELECT o.Id, o.CustomerId, c.Name as CustomerName, o.OrderDate,
               o.ShipAddress, o.ShipCity, o.ShipCountry, o.ShipPostalCode, o.Iva
        FROM Orders o
        JOIN Customers c ON o.CustomerId = c.Id
        WHERE o.Id = @Id
      `);
        if (orderResult.recordset.length === 0) {
            return res.status(404).json({ error: `Orden con Id ${id} no encontrada` });
        }
        const order = orderResult.recordset[0];
        // Seguridad: Si es cliente, ocultar si no es suya
        const isCustomer = req.user?.roles.includes('Customer');
        if (isCustomer && order.CustomerId !== req.user?.id) {
            return res.status(404).json({ error: `Orden con Id ${id} no encontrada` });
        }
        // 2. Obtener detalles de orden
        const detailsResult = await db_1.poolSales.request()
            .input('OrderId', mssql_1.default.Int, id)
            .query(`
        SELECT od.ProductId, p.Name as ProductName, od.Quantity, od.UnitPrice,
               (od.Quantity * od.UnitPrice) as Subtotal
        FROM OrderDetails od
        JOIN Products p ON od.ProductId = p.Id
        WHERE od.OrderId = @OrderId
      `);
        const details = detailsResult.recordset;
        const totalAmount = details.reduce((sum, d) => sum + d.Subtotal, 0);
        const itemCount = details.length;
        return res.status(200).json({
            id: order.Id,
            customerId: order.CustomerId,
            customerName: order.CustomerName,
            orderDate: order.OrderDate,
            shipAddress: order.ShipAddress,
            shipCity: order.ShipCity,
            shipCountry: order.ShipCountry,
            shipPostalCode: order.ShipPostalCode,
            iva: order.Iva,
            totalAmount: totalAmount,
            itemCount: itemCount,
            details: details
        });
    }
    catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Error interno del servidor' });
    }
};
exports.getOrderById = getOrderById;
// ==========================================
// 4. ELIMINAR ORDEN
// ==========================================
const deleteOrder = async (req, res) => {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) {
        return res.status(400).json({ error: 'ID de orden inválido' });
    }
    try {
        const checkResult = await db_1.poolSales.request()
            .input('Id', mssql_1.default.Int, id)
            .query('SELECT Id FROM Orders WHERE Id = @Id');
        if (checkResult.recordset.length === 0) {
            return res.status(404).json({ error: `Orden con Id ${id} no encontrada` });
        }
        // Eliminar primero los detalles y luego la cabecera
        await db_1.poolSales.request()
            .input('Id', mssql_1.default.Int, id)
            .query('DELETE FROM OrderDetails WHERE OrderId = @Id');
        await db_1.poolSales.request()
            .input('Id', mssql_1.default.Int, id)
            .query('DELETE FROM Orders WHERE Id = @Id');
        return res.status(200).json({
            id: id,
            message: 'Orden eliminada exitosamente'
        });
    }
    catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Error interno del servidor' });
    }
};
exports.deleteOrder = deleteOrder;
// ==========================================
// 5. OBTENER ULTIMO ID DE ORDEN
// ==========================================
const getLastOrderId = async (req, res) => {
    try {
        const result = await db_1.poolSales.query('SELECT MAX(Id) as lastId FROM Orders');
        const lastId = result.recordset[0].lastId || 0;
        return res.status(200).json({ lastId: lastId });
    }
    catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Error interno del servidor' });
    }
};
exports.getLastOrderId = getLastOrderId;
// ==========================================
// 6. OBTENER HORA DEL SERVIDOR
// ==========================================
const getServerTime = async (req, res) => {
    return res.status(200).json({ serverTime: new Date() });
};
exports.getServerTime = getServerTime;
