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
    eventId: { $ne: null },
    numberOfTickets: { $gt: 0 },
  };
  if (eventId !== undefined) {
    match.eventId = eventId;
  }

  const results = await bookingModel.aggregate([
    { $match: match },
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
      Number(result.bookedTickets),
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

      const data = events.map((event) => {
        const eventId = String(event._id);
        const totalTickets = Number(event.tickets);
        const ticketPrice = Number(event.ticketPrice);
        if (
          !isValidCapacity(totalTickets) ||
          !isValidTicketPrice(ticketPrice)
        ) {
          throw new TypeError(
            "An event has invalid ticket capacity or price data."
          );
        }

        const bookedTickets = bookedByEvent.get(eventId) || 0;
        const remainingTickets = Math.max(0, totalTickets - bookedTickets);
        const totalTicketValue = totalTickets * ticketPrice;
        const bookedRevenue = bookedTickets * ticketPrice;
        const availabilityStatus =
          bookedTickets > totalTickets
            ? "Over Capacity"
            : remainingTickets === 0
              ? "Sold Out"
              : "Available";

        summary.totalTicketCapacity += totalTickets;
        summary.totalBookedTickets += bookedTickets;
        summary.totalRemainingTickets += remainingTickets;
        summary.totalTicketValue += totalTicketValue;
        summary.totalConfirmedBookingRevenue += bookedRevenue;

        return {
          eventId,
          eventName: event.name,
          totalTickets,
          bookedTickets,
          remainingTickets,
          ticketPrice,
          totalTicketValue,
          bookedRevenue,
          availabilityStatus,
        };
      });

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
