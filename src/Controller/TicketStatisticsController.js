const EventModel = require("../Model/EventModel");
const BookingModel = require("../Model/AdminBookingModel");

const isValidCapacity = (value) =>
  Number.isSafeInteger(value) && value > 0;

const isValidTicketPrice = (value) =>
  Number.isFinite(value) && value >= 0;

const getConfirmedBookedTicketCounts = async (
  eventId,
  { BookingModel: bookingModel = BookingModel } = {}
) => {
  const match = {
    status: "Confirmed",
    eventId:
      eventId === undefined ? { $type: "objectId" } : eventId,
    sourceBookingId: { $type: "objectId" },
    numberOfTickets: { $type: "number", $gt: 0 },
  };

  const results = await bookingModel.aggregate([
    { $match: match },
    {
      $match: {
        $expr: {
          $eq: ["$numberOfTickets", { $trunc: "$numberOfTickets" }],
        },
      },
    },
    { $sort: { updatedAt: -1, createdAt: -1, _id: 1 } },
    {
      $group: {
        _id: "$sourceBookingId",
        eventId: { $first: "$eventId" },
        numberOfTickets: { $first: "$numberOfTickets" },
      },
    },
    {
      $group: {
        _id: "$eventId",
        bookedTickets: { $sum: "$numberOfTickets" },
      },
    },
  ]);
  return new Map(
    results.map((result) => [
      String(result._id),
      Number.isSafeInteger(result.bookedTickets) &&
      result.bookedTickets >= 0
        ? result.bookedTickets
        : null,
    ])
  );
};

const createTicketStatisticsController = ({
  EventModel: eventModel = EventModel,
  BookingModel: bookingModel = BookingModel,
} = {}) => {
  const getTicketStatistics = async (req, res) => {
    try {
      const [events, bookedByEvent] = await Promise.all([
        eventModel
          .find({})
          .select("-image -__v")
          .sort({ createdAt: -1 })
          .lean(),
        getConfirmedBookedTicketCounts(undefined, {
          BookingModel: bookingModel,
        }),
      ]);

      const summary = {
        totalEvents: events.length,
        totalTicketCapacity: 0,
        totalBookedTickets: 0,
        totalRemainingTickets: 0,
        totalTicketValue: 0,
        totalConfirmedBookingRevenue: 0,
      };
      let hasInvalidCapacity = false;
      let hasInvalidPrice = false;
      let hasInvalidBookingCount = false;

      const data = events.map((event) => {
        const eventId = String(event._id);
        const totalTickets = isValidCapacity(event.tickets)
          ? event.tickets
          : null;
        const rawTicketPrice = event.ticketPrice;
        const ticketPrice = isValidTicketPrice(rawTicketPrice)
          ? rawTicketPrice
          : null;
        const rawBookedTickets = bookedByEvent.has(eventId)
          ? bookedByEvent.get(eventId)
          : 0;
        const bookedTickets = Number.isSafeInteger(rawBookedTickets) &&
          rawBookedTickets >= 0
          ? rawBookedTickets
          : null;
        const remainingTickets =
          totalTickets !== null && bookedTickets !== null
            ? Math.max(0, totalTickets - bookedTickets)
            : null;
        const totalTicketValue =
          totalTickets !== null && ticketPrice !== null
            ? totalTickets * ticketPrice
            : null;
        const bookedRevenue =
          bookedTickets !== null && ticketPrice !== null
            ? bookedTickets * ticketPrice
            : null;
        const availabilityStatus =
          remainingTickets === null
            ? "Unavailable"
            : bookedTickets > totalTickets
              ? "Over Capacity"
              : remainingTickets === 0
                ? "Sold Out"
                : "Available";

        if (totalTickets === null) {
          hasInvalidCapacity = true;
        } else {
          summary.totalTicketCapacity += totalTickets;
        }
        if (bookedTickets === null) {
          hasInvalidBookingCount = true;
        } else {
          summary.totalBookedTickets += bookedTickets;
        }
        if (remainingTickets === null) {
          hasInvalidCapacity = true;
        } else {
          summary.totalRemainingTickets += remainingTickets;
        }
        if (ticketPrice === null) {
          hasInvalidPrice = true;
        }
        if (totalTicketValue !== null) {
          summary.totalTicketValue += totalTicketValue;
        }
        if (bookedRevenue !== null) {
          summary.totalConfirmedBookingRevenue += bookedRevenue;
        }

        return {
          eventId,
          eventName: typeof event.name === "string" ? event.name : null,
          totalTickets,
          bookedTickets,
          remainingTickets,
          ticketPrice,
          ticketPriceStatus:
            ticketPrice === null ? "unavailable" : "available",
          totalTicketValue,
          bookedRevenue,
          availabilityStatus,
        };
      });

      if (hasInvalidCapacity) {
        summary.totalTicketCapacity = null;
        summary.totalRemainingTickets = null;
        summary.totalTicketValue = null;
      }
      if (hasInvalidBookingCount) {
        summary.totalBookedTickets = null;
        summary.totalRemainingTickets = null;
        summary.totalConfirmedBookingRevenue = null;
      }
      if (hasInvalidPrice) {
        summary.totalTicketValue = null;
        summary.totalConfirmedBookingRevenue = null;
      }

      return res.status(200).json({
        success: true,
        data,
        summary,
      });
    } catch (error) {
      console.error("TICKET STATISTICS ERROR:", error.name, error.code);
      return res.status(500).json({
        success: false,
        message: "Unable to retrieve ticket statistics.",
      });
    }
  };

  return { getTicketStatistics };
};

const defaultController = createTicketStatisticsController();

module.exports = {
  createTicketStatisticsController,
  getConfirmedBookedTicketCounts,
  getTicketStatistics: defaultController.getTicketStatistics,
  isValidCapacity,
  isValidTicketPrice,
};
