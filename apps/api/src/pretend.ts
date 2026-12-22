// Imported first by the command-line tools. Sample data is paid for with pretend money, even when Stripe is set up.
for (const k of Object.keys(process.env)) if (k.startsWith("STRIPE_")) delete process.env[k];
