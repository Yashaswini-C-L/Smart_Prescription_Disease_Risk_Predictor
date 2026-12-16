class PrescriptionSourceNotConnectedError extends Error {
  constructor() {
    super('Prescription records are not connected yet.');
    this.name = 'PrescriptionSourceNotConnectedError';
  }
}

// Replace only this body once the owned, current-record query is agreed.
// Return [] exclusively for a successful read with no eligible prescriptions.
async function getCurrentPrescriptions(userId) {
  throw new PrescriptionSourceNotConnectedError();
}

module.exports = { getCurrentPrescriptions, PrescriptionSourceNotConnectedError };
