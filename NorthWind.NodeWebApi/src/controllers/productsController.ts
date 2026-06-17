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

// ==========================================
// 1. OBTENER PRODUCTOS PAGINADOS Y FILTRADOS
// ==========================================
export const getProducts = async (req: AuthenticatedRequest, res: Response) => {
  const pageNumber = parseInt(req.query.pageNumber as string || '1', 10);
  const pageSize = parseInt(req.query.pageSize as string || '10', 10);
  const searchTerm = req.query.searchTerm as string || '';
  const searchField = req.query.searchField as string || 'name';
  const minPrice = req.query.minPrice ? parseFloat(req.query.minPrice as string) : null;
  const maxPrice = req.query.maxPrice ? parseFloat(req.query.maxPrice as string) : null;
  const isLowStock = req.query.isLowStock === 'true';
  const orderBy = req.query.orderBy as string || 'id';
  const orderDescending = req.query.orderDescending === 'true';

  try {
    const conditions: string[] = [];
    const request = poolSales.request();

    if (searchTerm) {
      if (searchField.toLowerCase() === 'id') {
        conditions.push("CAST(Id AS NVARCHAR) LIKE @SearchTerm + '%'");
      } else {
        conditions.push("LOWER(Name) LIKE @SearchTerm + '%'");
      }
      request.input('SearchTerm', sql.NVarChar, searchTerm.toLowerCase());
    }

    if (minPrice !== null && !isNaN(minPrice)) {
      conditions.push('UnitPrice >= @MinPrice');
      request.input('MinPrice', sql.Decimal(8, 2), minPrice);
    }

    if (maxPrice !== null && !isNaN(maxPrice)) {
      conditions.push('UnitPrice <= @MaxPrice');
      request.input('MaxPrice', sql.Decimal(8, 2), maxPrice);
    }

    if (isLowStock) {
      conditions.push('UnitsInStock < 10');
    }

    const whereClause = conditions.length > 0 ? 'WHERE ' + conditions.join(' AND ') : '';

    // Contar total
    const countResult = await request.query(`SELECT COUNT(*) as total FROM Products ${whereClause}`);
    const totalCount = countResult.recordset[0].total;

    // Determinar ordenamiento
    let orderCol = 'Id';
    if (orderBy.toLowerCase() === 'price') orderCol = 'UnitPrice';
    else if (orderBy.toLowerCase() === 'stock') orderCol = 'UnitsInStock';
    else if (orderBy.toLowerCase() === 'name') orderCol = 'Name';

    const orderDir = orderDescending ? 'DESC' : 'ASC';
    const offset = (pageNumber - 1) * pageSize;

    request.input('Offset', sql.Int, offset);
    request.input('PageSize', sql.Int, pageSize);

    // Obtener paginados
    const itemsResult = await request.query(`
      SELECT Id, Name, UnitsInStock, UnitPrice, ProfilePicture
      FROM Products
      ${whereClause}
      ORDER BY ${orderCol} ${orderDir}
      OFFSET @Offset ROWS
      FETCH NEXT @PageSize ROWS ONLY
    `);

    const items = itemsResult.recordset.map((p) => ({
      Id: p.Id,
      Name: p.Name,
      UnitsInStock: p.UnitsInStock,
      UnitPrice: p.UnitPrice,
      ProfilePictureBase64: p.ProfilePicture ? p.ProfilePicture.toString('base64') : null
    }));

    return res.status(200).json({
      Items: items,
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
// 2. OBTENER PRODUCTO POR ID
// ==========================================
export const getProductById = async (req: AuthenticatedRequest, res: Response) => {
  const id = parseInt(req.params.id, 10);

  if (isNaN(id)) {
    return res.status(400).json({ error: 'ID de producto inválido' });
  }

  try {
    const result = await poolSales.request()
      .input('Id', sql.Int, id)
      .query('SELECT Id, Name, UnitsInStock, UnitPrice, ProfilePicture FROM Products WHERE Id = @Id');

    if (result.recordset.length === 0) {
      return res.status(404).json({ error: `Producto con Id ${id} no encontrado` });
    }

    const p = result.recordset[0];
    return res.status(200).json({
      Id: p.Id,
      Name: p.Name,
      UnitsInStock: p.UnitsInStock,
      UnitPrice: p.UnitPrice,
      ProfilePictureBase64: p.ProfilePicture ? p.ProfilePicture.toString('base64') : null
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};

// ==========================================
// 3. CREAR PRODUCTO (ADMIN/ESCRITURA)
// ==========================================
export const createProduct = async (req: AuthenticatedRequest, res: Response) => {
  const { Name, UnitPrice, UnitsInStock, ProfilePictureBase64 } = req.body;

  if (!Name || UnitPrice === undefined || UnitsInStock === undefined) {
    return sendSalesValidationError(res, 'General', 'Nombre, precio y stock son campos requeridos');
  }

  try {
    // Validar si existe nombre duplicado
    const nameCheck = await poolSales.request()
      .input('Name', sql.NVarChar, Name)
      .query('SELECT Id FROM Products WHERE LOWER(Name) = LOWER(@Name)');

    if (nameCheck.recordset.length > 0) {
      return sendSalesValidationError(res, 'Name', 'Ya existe un producto con el mismo nombre');
    }

    let picBytes: Buffer | null = null;
    if (ProfilePictureBase64) {
      const base64Clean = ProfilePictureBase64.includes(',')
        ? ProfilePictureBase64.split(',')[1]
        : ProfilePictureBase64;
      picBytes = Buffer.from(base64Clean, 'base64');
    }

    const insertResult = await poolSales.request()
      .input('Name', sql.NVarChar, Name)
      .input('UnitPrice', sql.Decimal(8, 2), UnitPrice)
      .input('UnitsInStock', sql.Int, UnitsInStock)
      .input('ProfilePicture', sql.VarBinary, picBytes)
      .query(`
        INSERT INTO Products (Name, UnitPrice, UnitsInStock, ProfilePicture)
        OUTPUT inserted.Id
        VALUES (@Name, @UnitPrice, @UnitsInStock, @ProfilePicture)
      `);

    const generatedId = insertResult.recordset[0].Id;

    res.setHeader('Location', `/api/products/${generatedId}`);
    return res.status(201).json({
      id: generatedId,
      message: 'Producto creado exitosamente'
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};

// ==========================================
// 4. ACTUALIZAR PRODUCTO (ADMIN/ESCRITURA)
// ==========================================
export const updateProduct = async (req: AuthenticatedRequest, res: Response) => {
  const id = parseInt(req.params.id, 10);
  const { ProductId, Name, UnitPrice, UnitsInStock, ProfilePictureBase64 } = req.body;

  if (isNaN(id) || id !== ProductId) {
    return res.status(400).json({ error: 'El Id de la URL no coincide con el Id del producto' });
  }

  try {
    // Verificar que exista
    const checkProduct = await poolSales.request()
      .input('Id', sql.Int, id)
      .query('SELECT Id FROM Products WHERE Id = @Id');

    if (checkProduct.recordset.length === 0) {
      return res.status(404).json({ error: `Producto con Id ${id} no encontrado` });
    }

    // Verificar nombre duplicado excluyendo el actual
    const nameCheck = await poolSales.request()
      .input('Name', sql.NVarChar, Name)
      .input('Id', sql.Int, id)
      .query('SELECT Id FROM Products WHERE LOWER(Name) = LOWER(@Name) AND Id <> @Id');

    if (nameCheck.recordset.length > 0) {
      return sendSalesValidationError(res, 'Name', 'Ya existe otro producto con el mismo nombre');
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
      .input('Id', sql.Int, id)
      .input('Name', sql.NVarChar, Name)
      .input('UnitPrice', sql.Decimal(8, 2), UnitPrice)
      .input('UnitsInStock', sql.Int, UnitsInStock);

    if (picBytes) {
      request.input('ProfilePicture', sql.VarBinary, picBytes);
    }

    await request.query(`
      UPDATE Products
      SET Name = @Name, UnitPrice = @UnitPrice, UnitsInStock = @UnitsInStock ${picUpdate}
      WHERE Id = @Id
    `);

    return res.status(200).json({
      id: id,
      message: 'Producto actualizado exitosamente'
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};

// ==========================================
// 5. ELIMINAR PRODUCTO (ADMIN/ESCRITURA)
// ==========================================
export const deleteProduct = async (req: AuthenticatedRequest, res: Response) => {
  const id = parseInt(req.params.id, 10);

  if (isNaN(id)) {
    return res.status(400).json({ error: 'ID de producto inválido' });
  }

  try {
    const checkResult = await poolSales.request()
      .input('Id', sql.Int, id)
      .query('SELECT Id FROM Products WHERE Id = @Id');

    if (checkResult.recordset.length === 0) {
      return res.status(404).json({ error: 'Producto no encontrado' });
    }

    await poolSales.request()
      .input('Id', sql.Int, id)
      .query('DELETE FROM Products WHERE Id = @Id');

    return res.status(200).json({
      id: id,
      message: 'Producto eliminado exitosamente'
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};
