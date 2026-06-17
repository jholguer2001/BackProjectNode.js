"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importDefault(require("express"));
const cors_1 = __importDefault(require("cors"));
const dotenv_1 = __importDefault(require("dotenv"));
const db_1 = require("./config/db");
// Importar Middlewares
const auth_1 = require("./middleware/auth");
const errorLogger_1 = require("./middleware/errorLogger");
// Importar Controladores
const userController = __importStar(require("./controllers/userController"));
const customersController = __importStar(require("./controllers/customersController"));
const productsController = __importStar(require("./controllers/productsController"));
const ordersController = __importStar(require("./controllers/ordersController"));
const paymentsController = __importStar(require("./controllers/paymentsController"));
const logsController = __importStar(require("./controllers/logsController"));
dotenv_1.default.config();
const app = (0, express_1.default)();
const port = process.env.PORT || 5273;
// Middlewares globales
app.use((0, cors_1.default)());
app.use(express_1.default.json({ limit: '50mb' })); // Permitir base64 pesados (fotos)
app.use(express_1.default.urlencoded({ limit: '50mb', extended: true }));
// Definición de Roles del sistema
const ROLES_ALL = ['SuperUser', 'Administrator', 'Employee', 'Customer'];
const ROLES_WRITE = ['SuperUser', 'Administrator'];
const ROLES_READ = ['SuperUser', 'Administrator', 'Employee'];
const ROLES_EDITOR = ['SuperUser', 'Administrator', 'Customer'];
const ROLES_READER_2 = ['SuperUser', 'Administrator', 'Employee', 'Customer'];
// ==========================================
// RUTA BASE DE PRUEBA
// ==========================================
app.get('/', (req, res) => {
    res.json({ message: 'NorthWind Node.js Web API is running!' });
});
// ==========================================
// RUTAS DE MEMBRESÍA / USUARIOS (USER)
// ==========================================
app.post('/user/Register', userController.registerUser);
app.post('/user/Login', userController.loginUser);
app.post('/api/auth/logout', auth_1.authenticateJWT, userController.logoutUser);
app.get('/user/GetAllUsers', auth_1.authenticateJWT, (0, auth_1.requireRoles)(['Administrator', 'SuperUser']), userController.getAllUsers);
app.get('/api/users/:userId', auth_1.authenticateJWT, userController.getUserById);
app.get('/user/GetLockedOutUsers', auth_1.authenticateJWT, (0, auth_1.requireRoles)(['Administrator', 'SuperUser']), userController.getLockedOutUsers);
app.post('/user/UnlockUser', auth_1.authenticateJWT, (0, auth_1.requireRoles)(['Administrator', 'SuperUser']), userController.unlockUser);
app.post('/user/ChangeUserRole', auth_1.authenticateJWT, (0, auth_1.requireRoles)(['SuperUser']), userController.changeUserRole);
app.put('/user/UpdateUser', auth_1.authenticateJWT, userController.updateUser);
app.delete('/user/DeleteUser', auth_1.authenticateJWT, userController.deleteUser);
// ==========================================
// RUTAS DE CLIENTES (CUSTOMERS)
// ==========================================
app.post('/api/customers/register', customersController.registerCustomer);
app.post('/api/customers/login', customersController.loginCustomer);
app.post('/CreateCustomer', auth_1.authenticateJWT, (0, auth_1.requireRoles)(ROLES_WRITE), customersController.createCustomer);
app.put('/UpdateCustomer/:id', auth_1.authenticateJWT, (0, auth_1.requireRoles)(ROLES_EDITOR), customersController.updateCustomer);
app.delete('/DeleteCustomer/:id', auth_1.authenticateJWT, (0, auth_1.requireRoles)(ROLES_WRITE), customersController.deleteCustomer);
app.get('/api/customers', auth_1.authenticateJWT, (0, auth_1.requireRoles)(ROLES_READ), customersController.getCustomersPaged);
app.get('/GetCustomerById/:id', auth_1.authenticateJWT, (0, auth_1.requireRoles)(ROLES_READER_2), customersController.getCustomerById);
app.get('/api/customers/by-cedula/:cedula', customersController.getCustomerByCedula);
app.get('/api/customers/by-email/:email', customersController.getCustomerByEmail);
// ==========================================
// RUTAS DE PRODUCTOS (PRODUCTS)
// ==========================================
app.get('/api/products', auth_1.authenticateJWT, (0, auth_1.requireRoles)(ROLES_READER_2), productsController.getProducts);
app.get('/GetProductById/:id', auth_1.authenticateJWT, (0, auth_1.requireRoles)(ROLES_READER_2), productsController.getProductById);
app.post('/CreateProduct', auth_1.authenticateJWT, (0, auth_1.requireRoles)(ROLES_WRITE), productsController.createProduct);
app.put('/UpdateProduct/:id', auth_1.authenticateJWT, (0, auth_1.requireRoles)(ROLES_WRITE), productsController.updateProduct);
app.delete('/DeleteProduct/:id', auth_1.authenticateJWT, (0, auth_1.requireRoles)(ROLES_WRITE), productsController.deleteProduct);
// ==========================================
// RUTAS DE ÓRDENES (ORDERS)
// ==========================================
app.post('/CreateOrder', auth_1.authenticateJWT, (0, auth_1.requireRoles)(ROLES_READER_2), ordersController.createOrder);
app.get('/api/orders', auth_1.authenticateJWT, (0, auth_1.requireRoles)(ROLES_READER_2), ordersController.getOrders);
app.get('/GetOrderById/:id', auth_1.authenticateJWT, (0, auth_1.requireRoles)(ROLES_READER_2), ordersController.getOrderById);
app.delete('/DeleteOrder/:id', auth_1.authenticateJWT, (0, auth_1.requireRoles)(ROLES_WRITE), ordersController.deleteOrder);
app.get('/api/orders/last-id', auth_1.authenticateJWT, (0, auth_1.requireRoles)(ROLES_READER_2), ordersController.getLastOrderId);
app.get('/api/server-time', auth_1.authenticateJWT, (0, auth_1.requireRoles)(ROLES_READER_2), ordersController.getServerTime);
// ==========================================
// RUTAS DE PAGOS (STRIPE)
// ==========================================
app.post('/create-payment-intent', auth_1.authenticateJWT, (0, auth_1.requireRoles)(['Customer']), paymentsController.createPaymentIntent);
// ==========================================
// RUTAS DE LOGS Y ERRORES
// ==========================================
app.get('/api/logs/domain', logsController.getDomainLogs);
app.get('/api/logs/errors', logsController.getErrorLogs);
app.get('/api/logs/test-error', logsController.testError);
// Middleware global de manejo de excepciones (Debe ir al final)
app.use(errorLogger_1.errorLogger);
// Iniciar aplicación
const startServer = async () => {
    await (0, db_1.connectDBs)();
    app.listen(port, () => {
        console.log(`🚀 Node.js Express server is listening on port ${port}`);
    });
};
startServer();
