import { Response } from 'express';
import { AuthenticatedRequest } from '../middleware/auth';
import { poolSales } from '../config/db';
import sql from 'mssql';

// Helper para enviar errores de validación de negocio
const sendSalesValidationError = (res: Response, propertyName: string, errorMessage: string) => {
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
const logDomainInfo = async (information: string, userName: string) => {
  try {
    if (poolSales.connected) {
      await poolSales.request()
        .input('Information', sql.NVarChar, information)
        .input('UserName', sql.NVarChar, userName)
        .input('CreatedDate', sql.DateTime, new Date())
        .query('INSERT INTO DomainLogs (Information, UserName, CreatedDate) VALUES (@Information, @UserName, @CreatedDate)');
    }
  } catch (err) {
    console.error('Error writing domain log:', err);
  }
};

// ==========================================
// 1. CREAR ORDEN (CONCURRENCIA Y STOCK LOCK)
// ==========================================
export const createOrder = async (req: AuthenticatedRequest, res: Response) => {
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

  const transaction = new sql.Transaction(poolSales);

  let isTransactionActive = false;
  try {
    await transaction.begin();
    isTransactionActive = true;

    // 1. Bloquear productos y validar stock uno por uno
    for (const detail of OrderDetails) {
      const prodRes = await transaction.request()
        .input('ProductId', sql.Int, detail.ProductId)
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
        .input('ProductId', sql.Int, detail.ProductId)
        .input('NewStock', sql.Int, newStock)
        .query('UPDATE Products SET UnitsInStock = @NewStock WHERE Id = @ProductId');
    }

    // 2. Insertar orden de compra (encabezado)
    const orderDate = new Date();
    const shippingType = 3; // Road (default)
    const discountType = 1; // Percentage (default)
    const discount = 10.0;

    const orderRes = await transaction.request()
      .input('CustomerId', sql.NVarChar, CustomerId)
      .input('OrderDate', sql.DateTime, orderDate)
      .input('ShipAddress', sql.NVarChar, ShipAddress)
      .input('ShipCity', sql.NVarChar, ShipCity)
      .input('ShipCountry', sql.NVarChar, ShipCountry)
      .input('ShipPostalCode', sql.NVarChar, ShipPostalCode)
      .input('EmployeeId', sql.NVarChar, currentUserName)
      .input('ShippingType', sql.Int, shippingType)
      .input('DiscountType', sql.Int, discountType)
      .input('Discount', sql.Float, discount)
      .input('Iva', sql.Decimal(18, 2), Iva || 0.0)
      .query(`
        INSERT INTO Orders (CustomerId, OrderDate, ShipAddress, ShipCity, ShipCountry, ShipPostalCode, EmployeeId, ShippingType, DiscountType, Discount, Iva)
        OUTPUT inserted.Id
        VALUES (@CustomerId, @OrderDate, @ShipAddress, @ShipCity, @ShipCountry, @ShipPostalCode, @EmployeeId, @ShippingType, @DiscountType, @Discount, @Iva)
      `);

    const orderId = orderRes.recordset[0].Id;

    // 3. Insertar detalles de orden
    for (const detail of OrderDetails) {
      await transaction.request()
        .input('OrderId', sql.Int, orderId)
        .input('ProductId', sql.Int, detail.ProductId)
        .input('Quantity', sql.SmallInt, detail.Quantity)
        .input('UnitPrice', sql.Decimal(18, 2), detail.UnitPrice)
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
  } catch (err: any) {
    if (isTransactionActive) {
      await transaction.rollback();
    }

    const cancelMsg = `Creación de orden 0 cancelada.. Error: ${err.message}`;
    await logDomainInfo(cancelMsg, currentUserName);

    return sendSalesValidationError(res, 'Stock', err.message);
  }
};

// ==========================================
// 2. OBTENER ORDENES PAGINADAS
// ==========================================
export const getOrders = async (req: AuthenticatedRequest, res: Response) => {
  const pageNumber = parseInt(req.query.pageNumber as string || '1', 10);
  const pageSize = parseInt(req.query.pageSize as string || '10', 10);
  const orderDescending = req.query.orderDescending === 'true';

  const isCustomer = req.user?.roles.includes('Customer');
  const customerId = isCustomer ? req.user?.id : null;

  try {
    let whereClause = '';
    const request = poolSales.request();

    if (customerId) {
      whereClause = 'WHERE o.CustomerId = @CustomerId';
      request.input('CustomerId', sql.NVarChar, customerId);
    }

    // Contar total
    const countResult = await request.query(`SELECT COUNT(*) as total FROM Orders o ${whereClause}`);
    const totalCount = countResult.recordset[0].total;

    // Obtener paginados
    const offset = (pageNumber - 1) * pageSize;
    const orderDir = orderDescending ? 'DESC' : 'ASC';

    request.input('Offset', sql.Int, offset);
    request.input('PageSize', sql.Int, pageSize);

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
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};

// ==========================================
// 3. OBTENER DETALLE DE ORDEN POR ID
// ==========================================
export const getOrderById = async (req: AuthenticatedRequest, res: Response) => {
  const id = parseInt(req.params.id, 10);

  if (isNaN(id)) {
    return res.status(400).json({ error: 'ID de orden inválido' });
  }

  try {
    // 1. Buscar orden con nombre de cliente
    const orderResult = await poolSales.request()
      .input('Id', sql.Int, id)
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
    const detailsResult = await poolSales.request()
      .input('OrderId', sql.Int, id)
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
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};

// ==========================================
// 4. ELIMINAR ORDEN
// ==========================================
export const deleteOrder = async (req: AuthenticatedRequest, res: Response) => {
  const id = parseInt(req.params.id, 10);

  if (isNaN(id)) {
    return res.status(400).json({ error: 'ID de orden inválido' });
  }

  try {
    const checkResult = await poolSales.request()
      .input('Id', sql.Int, id)
      .query('SELECT Id FROM Orders WHERE Id = @Id');

    if (checkResult.recordset.length === 0) {
      return res.status(404).json({ error: `Orden con Id ${id} no encontrada` });
    }

    // Eliminar primero los detalles y luego la cabecera
    await poolSales.request()
      .input('Id', sql.Int, id)
      .query('DELETE FROM OrderDetails WHERE OrderId = @Id');

    await poolSales.request()
      .input('Id', sql.Int, id)
      .query('DELETE FROM Orders WHERE Id = @Id');

    return res.status(200).json({
      id: id,
      message: 'Orden eliminada exitosamente'
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};

// ==========================================
// 5. OBTENER ULTIMO ID DE ORDEN
// ==========================================
export const getLastOrderId = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = await poolSales.query('SELECT MAX(Id) as lastId FROM Orders');
    const lastId = result.recordset[0].lastId || 0;
    return res.status(200).json({ lastId: lastId });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};

// ==========================================
// 6. OBTENER HORA DEL SERVIDOR
// ==========================================
export const getServerTime = async (req: AuthenticatedRequest, res: Response) => {
  return res.status(200).json({ serverTime: new Date() });
};
