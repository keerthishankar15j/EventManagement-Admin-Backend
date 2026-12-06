const SuspiciousUserAssessment = require(
  "../Model/SuspiciousUserAssessmentModel"
);
const {
  reassessUser: defaultReassessUser,
} = require("../Service/SuspiciousUserDetectionService");

const categories = new Set(["low", "suspicious", "high"]);
const escapeRegex = (value) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const safeErrorLog = (label, error) =>
  console.error(label, error.name, error.code);

const createSuspiciousUserController = ({
  AssessmentModel = SuspiciousUserAssessment,
  reassessUser = defaultReassessUser,
} = {}) => {
  const listSuspiciousUsers = async (req, res) => {
    const page = Number(req.query.page ?? 1);
    const limit = Number(req.query.limit ?? 50);
    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100
    ) {
      return res.status(400).json({
        success: false,
        message: "page must be positive and limit must be between 1 and 100.",
      });
    }

    const filter = {};
    if (req.query.category === undefined) {
      filter.riskCategory = { $in: ["suspicious", "high"] };
    } else if (
      typeof req.query.category !== "string" ||
      !categories.has(req.query.category)
    ) {
      return res.status(400).json({
        success: false,
        message: "category must be low, suspicious, or high.",
      });
    } else {
      filter.riskCategory = req.query.category;
    }

    if (req.query.search !== undefined) {
      if (
        typeof req.query.search !== "string" ||
        req.query.search.trim().length > 254
      ) {
        return res.status(400).json({
          success: false,
          message: "search must be a string of at most 254 characters.",
        });
      }

      const search = req.query.search.trim();
      if (search) {
        const pattern = new RegExp(escapeRegex(search), "i");
        filter.$or = [
          { userId: pattern },
          { userEmail: pattern },
        ];
      }
    }

    try {
      const [users, total] = await Promise.all([
        AssessmentModel.find(filter)
          .sort({ riskScore: -1, lastEvaluatedAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        AssessmentModel.countDocuments(filter),
      ]);

      return res.status(200).json({
        success: true,
        message: "Suspicious users retrieved successfully",
        data: {
          users,
          total,
          page,
          limit,
        },
        pagination: {
          page,
          limit,
          total,
          totalPages: total === 0 ? 0 : Math.ceil(total / limit),
        },
      });
    } catch (error) {
      safeErrorLog("SUSPICIOUS USER LIST ERROR:", error);
      return res.status(500).json({
        success: false,
        message: "Unable to fetch suspicious user assessments.",
      });
    }
  };

  const getUserAssessment = async (req, res) => {
    const userId = req.params.userId;
    if (
      typeof userId !== "string" ||
      !userId.trim() ||
      userId.length > 128
    ) {
      return res.status(400).json({
        success: false,
        message: "userId is invalid.",
      });
    }

    try {
      const assessment = await AssessmentModel.findOne({
        identityKey: `id:${userId.trim()}`,
      }).lean();
      if (!assessment) {
        return res.status(404).json({
          success: false,
          message: "Risk assessment not found.",
        });
      }

      return res.status(200).json({
        success: true,
        data: assessment,
      });
    } catch (error) {
      safeErrorLog("SUSPICIOUS USER DETAIL ERROR:", error);
      return res.status(500).json({
        success: false,
        message: "Unable to fetch the user risk assessment.",
      });
    }
  };

  const reassessUserHandler = async (req, res) => {
    const userId = req.params.userId;
    if (
      typeof userId !== "string" ||
      !userId.trim() ||
      userId.length > 128
    ) {
      return res.status(400).json({
        success: false,
        message: "userId is invalid.",
      });
    }

    try {
      const assessment = await reassessUser({
        userId: userId.trim(),
      });
      if (assessment.skipped) {
        return res.status(404).json({
          success: false,
          message: "No login history is available for this user.",
        });
      }

      return res.status(200).json({
        success: true,
        data: assessment,
      });
    } catch (error) {
      safeErrorLog("SUSPICIOUS USER REASSESSMENT ERROR:", error);
      return res.status(500).json({
        success: false,
        message: "Unable to reassess the user at this time.",
      });
    }
  };

  return {
    listSuspiciousUsers,
    getUserAssessment,
    reassessUserHandler,
  };
};

const controller = createSuspiciousUserController();

module.exports = {
  ...controller,
  createSuspiciousUserController,
};
