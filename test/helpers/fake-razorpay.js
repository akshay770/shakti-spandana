// Preloaded by checkout.test.js so the payment flow can be tested without a Razorpay account.
// Test payment IDs look like "<name>__<order id>__<amount in paise>".
const modulePath = require.resolve("razorpay");
let orderCount = 0;
const paidEarly = new Map();
const currencies = new Map();

class FakeRazorpay {
  constructor({ key_secret: secret }) {
    this.orders = {
      all: async () => {
        if (secret !== "fake-secret") throw { statusCode: 401, error: { description: "Authentication failed" } };
        return { items: [] };
      },
      create: async ({ amount, currency, notes }) => {
        const id = `order_fake${(orderCount += 1)}`;
        currencies.set(id, currency);
        if (notes.customer_name === "Closed Early") {
          paidEarly.set(id, [{ id: `pay_early__${id}__${amount}`, status: "captured" }]);
        }
        return { id };
      },
      fetchPayments: async (id) => ({ items: paidEarly.get(id) || [] }),
    };
    this.payments = {
      fetch: async (id) => {
        const [, orderId, amount] = id.split("__");
        return { id, order_id: orderId, amount: Number(amount), currency: currencies.get(orderId), status: "captured" };
      },
    };
  }
}

require.cache[modulePath] = { id: modulePath, filename: modulePath, loaded: true, exports: FakeRazorpay };
