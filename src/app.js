require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const config = require('./config');
const reconcileRouter = require('./routes/reconcile');

const app = express();

app.use(express.json());

// Routes
app.use('/', reconcileRouter);

// 404 handler
app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Global error handler
app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: err.message || 'Internal server error' });
});

async function start() {
  await mongoose.connect(config.mongoUri);
  console.log(`Connected to MongoDB at ${config.mongoUri}`);

  app.listen(config.port, () => {
    console.log(`Reconciliation engine running on http://localhost:${config.port}`);
  });
}

start().catch((err) => {
  console.error('Failed to start:', err);
  process.exit(1);
});

module.exports = app;
