"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.errorLogger = void 0;
const db_1 = require("../config/db");
const mssql_1 = __importDefault(require("mssql"));
const errorLogger = async (err, req, res, next) => {
    const message = err.message || 'Error desconocido';
    const stackTrace = err.stack || '';
    const source = req.originalUrl || 'Express Server';
    const user = req.user?.email || 'System';
    const date = new Date();
    console.error(`[EXCEPCIÓN EN EL SERVIDOR] ${message}\nStack: ${stackTrace}`);
    try {
        if (db_1.poolSales.connected) {
            await db_1.poolSales.request()
                .input('Message', mssql_1.default.NVarChar, message)
                .input('StackTrace', mssql_1.default.NVarChar, stackTrace)
                .input('Source', mssql_1.default.NVarChar, source)
                .input('User', mssql_1.default.NVarChar, user)
                .input('Date', mssql_1.default.DateTime, date)
                .query('INSERT INTO ErrorLogs (Message, StackTrace, Source, [User], Date) VALUES (@Message, @StackTrace, @Source, @User, @Date)');
        }
    }
    catch (dbErr) {
        console.error('Error al guardar log de error en base de datos:', dbErr);
    }
    res.status(500).json({
        title: 'Internal Server Error',
        detail: message,
        instance: req.originalUrl,
    });
};
exports.errorLogger = errorLogger;
