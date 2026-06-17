import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { connectDBs } from './config/db';

// Importar Middlewares
import { authenticateJWT, requireRoles } from './middleware/auth';
import { errorLogger } from './middleware/errorLogger';

// Importar Controladores
import * as userController from './controllers/userController';
import * as customersController from './controllers/customersController';
import * as productsController from './controllers/productsController';
import * as ordersController from './controllers/ordersController';
import * as paymentsController from './controllers/paymentsController';
import * as logsController from './controllers/logsController';

dotenv.config();

const app = express();
const port = process.env.PORT || 5273;

// Middlewares globales
app.use(cors());
app.use(express.json({ limit: '50mb' })); // Permitir base64 pesados (fotos)
app.use(express.urlencoded({ limit: '50mb', extended: true }));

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
app.post('/api/auth/logout', authenticateJWT, userController.logoutUser);

app.get('/user/GetAllUsers', authenticateJWT, requireRoles(['Administrator', 'SuperUser']), userController.getAllUsers);
app.get('/api/users/:userId', authenticateJWT, userController.getUserById);
app.get('/user/GetLockedOutUsers', authenticateJWT, requireRoles(['Administrator', 'SuperUser']), userController.getLockedOutUsers);

app.post('/user/UnlockUser', authenticateJWT, requireRoles(['Administrator', 'SuperUser']), userController.unlockUser);
app.post('/user/ChangeUserRole', authenticateJWT, requireRoles(['SuperUser']), userController.changeUserRole);

app.put('/user/UpdateUser', authenticateJWT, userController.updateUser);
app.delete('/user/DeleteUser', authenticateJWT, userController.deleteUser);

// ==========================================
// RUTAS DE CLIENTES (CUSTOMERS)
// ==========================================
app.post('/api/customers/register', customersController.registerCustomer);
app.post('/api/customers/login', customersController.loginCustomer);

app.post('/CreateCustomer', authenticateJWT, requireRoles(ROLES_WRITE), customersController.createCustomer);
app.put('/UpdateCustomer/:id', authenticateJWT, requireRoles(ROLES_EDITOR), customersController.updateCustomer);
app.delete('/DeleteCustomer/:id', authenticateJWT, requireRoles(ROLES_WRITE), customersController.deleteCustomer);

app.get('/api/customers', authenticateJWT, requireRoles(ROLES_READ), customersController.getCustomersPaged);
app.get('/GetCustomerById/:id', authenticateJWT, requireRoles(ROLES_READER_2), customersController.getCustomerById);

app.get('/api/customers/by-cedula/:cedula', customersController.getCustomerByCedula);
app.get('/api/customers/by-email/:email', customersController.getCustomerByEmail);

// ==========================================
// RUTAS DE PRODUCTOS (PRODUCTS)
// ==========================================
app.get('/api/products', authenticateJWT, requireRoles(ROLES_READER_2), productsController.getProducts);
app.get('/GetProductById/:id', authenticateJWT, requireRoles(ROLES_READER_2), productsController.getProductById);

app.post('/CreateProduct', authenticateJWT, requireRoles(ROLES_WRITE), productsController.createProduct);
app.put('/UpdateProduct/:id', authenticateJWT, requireRoles(ROLES_WRITE), productsController.updateProduct);
app.delete('/DeleteProduct/:id', authenticateJWT, requireRoles(ROLES_WRITE), productsController.deleteProduct);

// ==========================================
// RUTAS DE ÓRDENES (ORDERS)
// ==========================================
app.post('/CreateOrder', authenticateJWT, requireRoles(ROLES_READER_2), ordersController.createOrder);
app.get('/api/orders', authenticateJWT, requireRoles(ROLES_READER_2), ordersController.getOrders);
app.get('/GetOrderById/:id', authenticateJWT, requireRoles(ROLES_READER_2), ordersController.getOrderById);
app.delete('/DeleteOrder/:id', authenticateJWT, requireRoles(ROLES_WRITE), ordersController.deleteOrder);

app.get('/api/orders/last-id', authenticateJWT, requireRoles(ROLES_READER_2), ordersController.getLastOrderId);
app.get('/api/server-time', authenticateJWT, requireRoles(ROLES_READER_2), ordersController.getServerTime);

// ==========================================
// RUTAS DE PAGOS (STRIPE)
// ==========================================
app.post('/create-payment-intent', authenticateJWT, requireRoles(['Customer']), paymentsController.createPaymentIntent);

// ==========================================
// RUTAS DE LOGS Y ERRORES
// ==========================================
app.get('/api/logs/domain', logsController.getDomainLogs);
app.get('/api/logs/errors', logsController.getErrorLogs);
app.get('/api/logs/test-error', logsController.testError);

// Middleware global de manejo de excepciones (Debe ir al final)
app.use(errorLogger);

// Iniciar aplicación
const startServer = async () => {
  await connectDBs();
  app.listen(port, () => {
    console.log(`🚀 Node.js Express server is listening on port ${port}`);
  });
};

startServer();
