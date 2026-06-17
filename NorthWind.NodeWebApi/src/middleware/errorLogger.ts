import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from './auth';
import { poolSales } from '../config/db';
import sql from 'mssql';

export const errorLogger = async (err: any, req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  const message = err.message || 'Error desconocido';
  const stackTrace = err.stack || '';
  const source = req.originalUrl || 'Express Server';
  const user = req.user?.email || 'System';
  const date = new Date();

  console.error(`[EXCEPCIÓN EN EL SERVIDOR] ${message}\nStack: ${stackTrace}`);

  try {
    if (poolSales.connected) {
      await poolSales.request()
        .input('Message', sql.NVarChar, message)
        .input('StackTrace', sql.NVarChar, stackTrace)
        .input('Source', sql.NVarChar, source)
        .input('User', sql.NVarChar, user)
        .input('Date', sql.DateTime, date)
        .query('INSERT INTO ErrorLogs (Message, StackTrace, Source, [User], Date) VALUES (@Message, @StackTrace, @Source, @User, @Date)');
    }
  } catch (dbErr) {
    console.error('Error al guardar log de error en base de datos:', dbErr);
  }

  res.status(500).json({
    title: 'Internal Server Error',
    detail: message,
    instance: req.originalUrl,
  });
};
