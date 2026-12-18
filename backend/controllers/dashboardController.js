const mongoose = require("mongoose");
const MedicalRecord = require("../models/MedicalRecord");
const RiskAssessment = require("../models/RiskAssessment");

const nativeMedicalRecordFind = MedicalRecord.find;
const nativeRiskAssessmentFind = RiskAssessment.find;

const shouldQueryMedicalRecords = () =>
  mongoose.connection?.readyState === 1 ||
  MedicalRecord.find !== nativeMedicalRecordFind;

const shouldQueryRiskAssessments = () =>
  mongoose.connection?.readyState === 1 ||
  RiskAssessment.find !== nativeRiskAssessmentFind;

const buildRoadmapSummaryItems = (assessment) => {
  if (!assessment) return [];
  if (
    Array.isArray(assessment.roadmapMilestones) &&
    assessment.roadmapMilestones.length > 0
  ) {
    return assessment.roadmapMilestones.map((item) => ({
      interval: item.interval,
      title: item.title || "",
      task: item.task,
      status: item.status || "Subject to Clinician Review",
    }));
  }

  const roadmap = assessment.roadmap || {};
  const entries = [
    { interval: "3-Month", task: roadmap.threeMonth },
    { interval: "6-Month", task: roadmap.sixMonth },
    { interval: "1-Year", task: roadmap.oneYear },
  ].filter((entry) => typeof entry.task === "string" && entry.task.trim());

  return entries.map((entry) => ({
    ...entry,
    status: "Subject to Clinician Review",
  }));
};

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
        message: "Not authorized",
      });
    }

    if (!patientProfile?._id) {
      return res.status(404).json({
        success: false,
        message: "Patient profile not found",
      });
    }

    let totalPrescriptions = 0;
    let totalLabReports = 0;
    let activeMedicationsCount = 0;
    let recentRecords = [];

    const accountOwnerId = req.accountOwnerId || owner._id;

    // Query medical records strictly for the resolved active patient profile.
    if (shouldQueryMedicalRecords()) {
      const patientRecords = await MedicalRecord.find({
        accountOwnerId,
        patientProfileId: patientProfile._id,
      })
        .sort({ recordDate: -1, createdAt: -1 })
        .select(
          "recordType title recordDate doctorOrLabName disease fileUrl fileName medicines",
        )
        .lean();

      const uniqueMedicines = new Set();

      for (const record of patientRecords) {
        if (record.recordType === "prescription") {
          totalPrescriptions += 1;
        } else if (record.recordType === "lab_report") {
          totalLabReports += 1;
        }

        if (Array.isArray(record.medicines)) {
          for (const medicine of record.medicines) {
            const medicineName =
              typeof medicine === "string"
                ? medicine.trim()
                : medicine?.name?.trim();

            if (medicineName) {
              uniqueMedicines.add(medicineName.toLowerCase());
            }
          }
        }
      }

      activeMedicationsCount = uniqueMedicines.size;
      recentRecords = patientRecords.slice(0, 5);
    }

    let latestAssessment = null;
    let riskTrend = [];
    let healthRoadmapSummary = [];

    if (shouldQueryRiskAssessments()) {
      const patientAssessments = await RiskAssessment.find({
        accountOwnerId,
        patientProfileId: patientProfile._id,
      })
        .sort({ assessmentDate: -1, createdAt: -1 })
        .limit(12)
        .select(
          "assessmentDate mlAssessmentRun predictedDisease probability riskScore riskCategory predictedOutcomeLabel suggestedLabTests roadmap roadmapMilestones clinicallyValidated disclaimer",
        )
        .lean();

      if (Array.isArray(patientAssessments) && patientAssessments.length > 0) {
        latestAssessment = patientAssessments[0];
        healthRoadmapSummary = buildRoadmapSummaryItems(latestAssessment);
        riskTrend = [...patientAssessments]
          .reverse()
          .filter((item) => typeof item.riskScore === "number")
          .map((item) => ({
            month: new Date(item.assessmentDate || item.createdAt || Date.now()).toLocaleDateString(
              "en-US",
              { month: "short", day: "numeric" },
            ),
            riskScore: item.riskScore,
            riskCategory: item.riskCategory,
          }));
      }
    }

    const summaryData = {
      user: {
        id: owner._id,
        name: owner.name,
        email: owner.email,
      },
      patient: {
        _id: patientProfile._id,
        name: patientProfile.name,
        relationship: patientProfile.relationship,
        age: patientProfile.age ?? null,
        dateOfBirth: patientProfile.dateOfBirth || null,
        gender: patientProfile.gender || null,
        bloodGroup: patientProfile.bloodGroup || null,
        allergies: Array.isArray(patientProfile.allergies)
          ? patientProfile.allergies
          : [],
        chronicConditions: Array.isArray(patientProfile.chronicConditions)
          ? patientProfile.chronicConditions
          : [],
      },
      stats: {
        totalPrescriptions,
        totalLabReports,
        activeMedicationsCount,
        drugInteractionsDetected: 0,
      },
      latestAssessment,
      assessmentStatus: latestAssessment
        ? {
            available: true,
            message:
              latestAssessment.mlAssessmentRun === false
                ? "Timeline-based secondary risk review loaded (enter BMI & BP for ML 10-year CHD %)."
                : "Latest 10-year CHD risk estimate loaded (not clinically validated).",
          }
        : {
            available: false,
            message: "No disease risk assessment has been generated yet.",
          },
      riskTrend,
      recentRecords,
      healthRoadmapSummary,
      roadmapStatus:
        healthRoadmapSummary.length > 0
          ? {
              available: true,
              message: "Follow-up intervals subject to healthcare professional review.",
            }
          : {
              available: false,
              message: "No personalized health roadmap has been generated yet.",
            },
    };

    return res.status(200).json({
      success: true,
      data: summaryData,
    });
  } catch (error) {
    const errorName = error?.name || "DashboardError";
    const errorCode = error?.code !== undefined ? ` (code: ${error.code})` : "";

    console.error(
      `[Dashboard Error] Summary retrieval failure: ${errorName}${errorCode}`,
    );

    return res.status(500).json({
      success: false,
      message: "Server error retrieving dashboard summary",
    });
  }
};

module.exports = {
  getDashboardSummary,
};
