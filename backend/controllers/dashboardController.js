// @desc    Get dashboard summary metrics for patient
// @route   GET /api/dashboard/summary
// @access  Private
const getDashboardSummary = async (req, res) => {
  try {
    // Member 1 provides foundational dashboard stats.
    // As other members implement records and assessments, this cleanly aggregates data.
    const summaryData = {
      user: {
        id: req.user._id,
        name: req.user.name,
        email: req.user.email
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
      healthRoadmapSummary: [
        { interval: "3 Months", task: "Routine Fasting Blood Sugar (FBS) review", status: "Upcoming" },
        { interval: "6 Months", task: "Lipid Profile panel & BP monitoring", status: "Scheduled" },
        { interval: "1 Year", task: "Comprehensive Annual Physical Examination", status: "Pending" }
      ]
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
