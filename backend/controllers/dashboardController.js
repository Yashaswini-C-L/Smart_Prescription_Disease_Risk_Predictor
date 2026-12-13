// @desc    Get dashboard summary metrics for resolved patient profile
// @route   GET /api/dashboard/summary
// @access  Private
const getDashboardSummary = async (req, res) => {
  try {
    const owner = req.user;
    const patientProfile = req.patientProfile;

    if (!owner?._id) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized'
      });
    }

    if (!patientProfile?._id) {
      return res.status(404).json({
        success: false,
        message: 'Patient profile not found'
      });
    }

    // Account-owner details stay separate from the resolved PatientProfile clinical summary.
    // Unimplemented modules return honest unavailable/empty values without fabricated risk or clinical metrics.
    const summaryData = {
      user: {
        id: owner._id,
        name: owner.name,
        email: owner.email
      },
      patient: {
        _id: patientProfile._id,
        name: patientProfile.name,
        relationship: patientProfile.relationship,
        age: patientProfile.age ?? null,
        dateOfBirth: patientProfile.dateOfBirth || null,
        gender: patientProfile.gender || null,
        bloodGroup: patientProfile.bloodGroup || null,
        allergies: Array.isArray(patientProfile.allergies) ? patientProfile.allergies : [],
        chronicConditions: Array.isArray(patientProfile.chronicConditions)
          ? patientProfile.chronicConditions
          : []
      },
      stats: {
        totalPrescriptions: 0,
        totalLabReports: 0,
        activeMedicationsCount: 0,
        drugInteractionsDetected: 0
      },
      latestAssessment: null,
      assessmentStatus: {
        available: false,
        message: 'No disease risk assessment has been generated yet.'
      },
      riskTrend: [],
      recentRecords: [],
      healthRoadmapSummary: [],
      roadmapStatus: {
        available: false,
        message: 'No personalized health roadmap has been generated yet.'
      }
    };

    res.status(200).json({
      success: true,
      data: summaryData
    });
  } catch (error) {
    const errorName = error?.name || 'DashboardError';
    const errorCode = error?.code !== undefined ? ` (code: ${error.code})` : '';
    console.error(`[Dashboard Error] Summary retrieval failure: ${errorName}${errorCode}`);
    res.status(500).json({
      success: false,
      message: 'Server error retrieving dashboard summary'
    });
  }
};

module.exports = {
  getDashboardSummary
};
