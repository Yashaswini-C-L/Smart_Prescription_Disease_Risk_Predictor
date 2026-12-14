import mongoose from 'mongoose';

export async function connect() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error('MONGODB_URI is required.');
  }
  await mongoose.connect(uri, {
    autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000
  });
  console.log('Connected database:', mongoose.connection.name);
}

export async function run(task) {
  const start = performance.now();
  try {
    await task();
  } catch (error) {
    // Driver and parser messages can include input or connection details.
    console.error(error.constructor === Error ? error.message : error.name + ' (code ' + (error.code ?? 'unavailable') + ')');
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
    console.log('Elapsed seconds:', ((performance.now() - start) / 1000).toFixed(3));
  }
}
