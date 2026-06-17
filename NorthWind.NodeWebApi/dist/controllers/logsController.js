"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.testError = exports.getErrorLogs = exports.getDomainLogs = void 0;
const db_1 = require("../config/db");
const mssql_1 = __importDefault(require("mssql"));
// ==========================================
// 1. OBTENER LOGS DE DOMINIO
// ==========================================
const getDomainLogs = async (req, res) => {
    const page = parseInt(req.query.page || '1', 10);
    const take = parseInt(req.query.take || '10', 10);
    try {
        const countResult = await db_1.poolSales.query('SELECT COUNT(*) as total FROM DomainLogs');
        const totalCount = countResult.recordset[0].total;
        const offset = (page - 1) * take;
        const itemsResult = await db_1.poolSales.request()
            .input('Offset', mssql_1.default.Int, offset)
            .input('Take', mssql_1.default.Int, take)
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
    }
    catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Error interno del servidor' });
    }
};
exports.getDomainLogs = getDomainLogs;
// ==========================================
// 2. OBTENER LOGS DE ERRORES
// ==========================================
const getErrorLogs = async (req, res) => {
    const page = parseInt(req.query.page || '1', 10);
    const take = parseInt(req.query.take || '10', 10);
    try {
        const countResult = await db_1.poolSales.query('SELECT COUNT(*) as total FROM ErrorLogs');
        const totalCount = countResult.recordset[0].total;
        const offset = (page - 1) * take;
        const itemsResult = await db_1.poolSales.request()
            .input('Offset', mssql_1.default.Int, offset)
            .input('Take', mssql_1.default.Int, take)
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
    }
    catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Error interno del servidor' });
    }
};
exports.getErrorLogs = getErrorLogs;
// ==========================================
// 3. GENERAR ERROR DE PRUEBA
// ==========================================
const testError = async (req, res) => {
    throw new Error('Prueba de Error: El Middleware debería capturar esto y guardarlo en la BD.');
};
exports.testError = testError;
