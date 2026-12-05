const express = require("express");

const {
  getUserLoginDetails,
} = require(
  "../Controller/UserActivityController"
);
const {
  getLoginEvents,
  getLoginEvent,
  getLoginStats,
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
  getLoginEventHandler = getLoginEvent,
  getLoginStatsHandler = getLoginStats,
  getUserLoginDetailsHandler = getUserLoginDetails,
  listSuspiciousUsersHandler = listSuspiciousUsers,
  getUserAssessmentHandler = getUserAssessment,
  reassessUserHandler = defaultReassessUserHandler,
} = {}) => {
  const router = express.Router();

  router.use(authenticateAdmin);
  router.get("/events", getLoginEventsHandler);
  router.get("/events/:eventId", getLoginEventHandler);
  router.get("/stats", getLoginStatsHandler);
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
