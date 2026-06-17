"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createPaymentIntent = void 0;
const stripe_1 = __importDefault(require("stripe"));
const dotenv_1 = __importDefault(require("dotenv"));
dotenv_1.default.config();
const stripeKey = process.env.STRIPE_SECRET_KEY || 'sk_test_51TdX7c2QYuaJbvVgSnmdv6wQrGwq97zHEcN7Ewym1OQSC3oM0tM4Kyz1HbwpjLM7FDXy3TQb5RWJOoQDPgOi9Y0400zZtADG1C';
const stripe = new stripe_1.default(stripeKey, {
    apiVersion: '2023-10-16',
});
const createPaymentIntent = async (req, res) => {
    const amountVal = req.body.amount !== undefined ? req.body.amount : req.body.Amount;
    if (amountVal === undefined || isNaN(Number(amountVal))) {
        return res.status(400).json({ error: 'Monto inválido' });
    }
    try {
        const amountInCents = Math.round(Number(amountVal) * 100);
        const paymentIntent = await stripe.paymentIntents.create({
            amount: amountInCents,
            currency: 'eur',
            payment_method_types: ['card', 'paypal'],
        });
        return res.status(200).json({ clientSecret: paymentIntent.client_secret });
    }
    catch (err) {
        console.error('Error creating Stripe Payment Intent:', err);
        return res.status(500).json({ error: err.message || 'Error en Stripe' });
    }
};
exports.createPaymentIntent = createPaymentIntent;
