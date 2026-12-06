const express = require("express");

const {
  getUserLoginDetails,
} = require(
  "../Controller/UserActivityController"
);
const {
  getHighRiskLoginEvents,
  getLoginEvents,
  getLoginEvent,
  getLoginStats,
  getSuspiciousLoginEvents,
  updateReviewStatus,
} = require("../Controller/SecurityEventController");
const {
  getUserAssessment,
  listSuspiciousUsers,
  reassessUserHandler: defaultReassessUserHandler,
} = require("../Controller/SuspiciousUserController");
const requireAdmin = require("../middleware/adminAuth");

const createUserActivityRouter = ({
  authenticateAdmin = requireAdmin,
  getLoginEventsHandler = getLoginEvents,
  getSuspiciousLoginEventsHandler = getSuspiciousLoginEvents,
  getHighRiskLoginEventsHandler = getHighRiskLoginEvents,
  getLoginEventHandler = getLoginEvent,
  getLoginStatsHandler = getLoginStats,
  updateReviewStatusHandler = updateReviewStatus,
  getUserLoginDetailsHandler = getUserLoginDetails,
  listSuspiciousUsersHandler = listSuspiciousUsers,
  getUserAssessmentHandler = getUserAssessment,
  reassessUserHandler = defaultReassessUserHandler,
} = {}) => {
  const router = express.Router();

  router.use(authenticateAdmin);
  router.get("/events", getLoginEventsHandler);
  router.get("/events/suspicious", getSuspiciousLoginEventsHandler);
  router.get("/events/high-risk", getHighRiskLoginEventsHandler);
  router.get("/events/:eventId", getLoginEventHandler);
  router.get("/stats", getLoginStatsHandler);
  router.patch(
    "/events/:eventId/review",
    updateReviewStatusHandler
  );
  router.get("/suspicious-users", listSuspiciousUsersHandler);
  router.post(
    "/suspicious-users/:userId/reassess",
    reassessUserHandler
  );
  router.get(
    "/suspicious-users/:userId",
    getUserAssessmentHandler
  );
  router.get(
    "/users",
    authenticateAdmin,
    getUserLoginDetailsHandler
  );

  return router;
};

const router = createUserActivityRouter();

module.exports = router;
module.exports.createUserActivityRouter = createUserActivityRouter;
