const mongoose = require('mongoose');

async function run(task) {
  const start = performance.now();
  try {
    await task();
  } catch (error) {
    console.error(error.constructor === Error ? error.message : error.name + ' (code ' + (error.code ?? 'unavailable') + ')');
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
    console.log('Elapsed seconds:', ((performance.now() - start) / 1000).toFixed(3));
  }
}

module.exports = { run };
