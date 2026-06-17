import { Response } from 'express';
import { AuthenticatedRequest } from '../middleware/auth';
import { poolSales } from '../config/db';
import sql from 'mssql';

// ==========================================
// 1. OBTENER LOGS DE DOMINIO
// ==========================================
export const getDomainLogs = async (req: AuthenticatedRequest, res: Response) => {
  const page = parseInt(req.query.page as string || '1', 10);
  const take = parseInt(req.query.take as string || '10', 10);

  try {
    const countResult = await poolSales.query('SELECT COUNT(*) as total FROM DomainLogs');
    const totalCount = countResult.recordset[0].total;

    const offset = (page - 1) * take;
    const itemsResult = await poolSales.request()
      .input('Offset', sql.Int, offset)
      .input('Take', sql.Int, take)
      .query(`
        SELECT Id, Information, UserName as [User], CreatedDate as DateTime
        FROM DomainLogs
        ORDER BY CreatedDate DESC
        OFFSET @Offset ROWS
        FETCH NEXT @Take ROWS ONLY
      `);

    const items = itemsResult.recordset.map((l) => ({
      id: l.Id,
      information: l.Information,
      user: l.User,
      dateTime: l.DateTime
    }));

    return res.status(200).json({
      Items: items,
      TotalCount: totalCount,
      PageNumber: page,
      PageSize: take
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};

// ==========================================
// 2. OBTENER LOGS DE ERRORES
// ==========================================
export const getErrorLogs = async (req: AuthenticatedRequest, res: Response) => {
  const page = parseInt(req.query.page as string || '1', 10);
  const take = parseInt(req.query.take as string || '10', 10);

  try {
    const countResult = await poolSales.query('SELECT COUNT(*) as total FROM ErrorLogs');
    const totalCount = countResult.recordset[0].total;

    const offset = (page - 1) * take;
    const itemsResult = await poolSales.request()
      .input('Offset', sql.Int, offset)
      .input('Take', sql.Int, take)
      .query(`
        SELECT Id, Message, StackTrace, Source, [User], Date
        FROM ErrorLogs
        ORDER BY Date DESC
        OFFSET @Offset ROWS
        FETCH NEXT @Take ROWS ONLY
      `);

    const items = itemsResult.recordset.map((e) => ({
      id: e.Id,
      message: e.Message,
      stackTrace: e.StackTrace,
      source: e.Source,
      user: e.User,
      date: e.Date
    }));

    return res.status(200).json({
      Items: items,
      TotalCount: totalCount,
      PageNumber: page,
      PageSize: take
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};

// ==========================================
// 3. GENERAR ERROR DE PRUEBA
// ==========================================
export const testError = async (req: AuthenticatedRequest, res: Response) => {
  throw new Error('Prueba de Error: El Middleware debería capturar esto y guardarlo en la BD.');
};
