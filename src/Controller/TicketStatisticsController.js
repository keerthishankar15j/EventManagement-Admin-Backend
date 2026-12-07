const EventModel = require("../Model/EventModel");
const BookingModel = require("../Model/AdminBookingModel");
const mongoose = require("mongoose");

const isValidCapacity = (value) =>
  Number.isSafeInteger(value) && value > 0;

const isValidTicketPrice = (value) =>
  Number.isFinite(value) && value >= 0;

const getEventIdMatch = (eventId) => {
  if (eventId === undefined) {
    return {};
  }

  if (mongoose.Types.ObjectId.isValid(eventId)) {
    return {
      eventId: {
        $in: [
          String(eventId),
          new mongoose.Types.ObjectId(String(eventId)),
        ],
      },
    };
  }

  return { eventId: String(eventId) };
};

const getConfirmedBookingStatistics = async (
  eventId,
  {
    BookingModel: bookingModel = BookingModel,
    TicketCollection: ticketCollection,
  } = {}
) => {
  const sourceCollection =
    ticketCollection ||
    (
      mongoose.connection.readyState === 1
        ? mongoose.connection.db.collection("booktickets")
        : null
    );

  const baseMatch = {
    status: "Confirmed",
    numberOfTickets: { $type: "number", $gt: 0 },
    ...getEventIdMatch(eventId),
  };

  const sourcePipeline = [
    { $match: baseMatch },
    {
      $match: {
        $expr: {
          $eq: ["$numberOfTickets", { $trunc: "$numberOfTickets" }],
        },
      },
    },
    { $sort: { updatedAt: -1, createdAt: -1, _id: -1 } },
    {
      $group: {
        _id: "$_id",
        eventId: { $first: "$eventId" },
        numberOfTickets: { $first: "$numberOfTickets" },
        totalAmount: { $first: "$totalAmount" },
      },
    },
  ];

  const sourceRows = sourceCollection
    ? await sourceCollection.aggregate(sourcePipeline).toArray()
    : [];

  const adminPipeline = [
    { $match: baseMatch },
    {
      $match: {
        $expr: {
          $eq: ["$numberOfTickets", { $trunc: "$numberOfTickets" }],
        },
      },
    },
    { $sort: { updatedAt: -1, createdAt: -1, _id: -1 } },
    {
      $group: {
        _id: {
          $ifNull: ["$sourceBookingId", "$_id"],
        },
        eventId: { $first: "$eventId" },
        numberOfTickets: { $first: "$numberOfTickets" },
        totalAmount: { $first: "$totalAmount" },
      },
    },
  ];

  const adminRows = await bookingModel.aggregate(adminPipeline);

  const sourceIds = new Set(
    sourceRows
      .map((row) => String(row._id))
      .filter((identity) => identity)
  );

  const statistics = new Map();

  const addRow = (row) => {
    if (
      row.eventId === undefined ||
      row.eventId === null
    ) {
      return;
    }

    const ticketCount = Number(row.numberOfTickets);
    const revenue = Number(row.totalAmount);
    if (
      !Number.isSafeInteger(ticketCount) ||
      ticketCount <= 0
    ) {
      return;
    }

    const eventKey = String(row.eventId);
    const current = statistics.get(eventKey) || {
      bookedTickets: 0,
      bookedRevenue: 0,
    };

    current.bookedTickets += ticketCount;
    if (Number.isFinite(revenue) && revenue >= 0) {
      current.bookedRevenue += revenue;
    }

    statistics.set(eventKey, current);
  };

  for (const row of sourceRows) {
    addRow(row);
  }

  for (const row of adminRows) {
    const identity =
      row.identity ||
      row.sourceBookingId ||
      row._id;

    if (
      identity !== undefined &&
      identity !== null &&
      sourceIds.has(String(identity))
    ) {
      continue;
    }

    if (row.eventId !== undefined) {
      addRow(row);
    } else if (
      row._id !== undefined &&
      Number.isSafeInteger(row.bookedTickets)
    ) {
      const eventKey = String(row._id);
      statistics.set(eventKey, {
        bookedTickets: row.bookedTickets,
        bookedRevenue:
          Number.isFinite(row.bookedRevenue) &&
          row.bookedRevenue >= 0
            ? row.bookedRevenue
            : 0,
      });
    }
  }

  return statistics;
};

const getConfirmedBookedTicketCounts = async (
  eventId,
  options = {}
) => {
  const statistics = await getConfirmedBookingStatistics(
    eventId,
    options
  );

  return new Map(
    [...statistics].map(([eventKey, value]) => [
      eventKey,
      value.bookedTickets,
    ])
  );
};

const createTicketStatisticsController = ({
  EventModel: eventModel = EventModel,
  BookingModel: bookingModel = BookingModel,
  TicketCollection: ticketCollection,
} = {}) => {
  const getTicketStatistics = async (req, res) => {
    try {
      const [events, bookedByEvent] = await Promise.all([
        eventModel
          .find({})
          .select("-image -__v")
          .sort({ createdAt: -1 })
          .lean(),
        getConfirmedBookingStatistics(undefined, {
          BookingModel: bookingModel,
          TicketCollection: ticketCollection,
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
        const bookingStatistics = bookedByEvent.get(eventId) || {
          bookedTickets: 0,
          bookedRevenue: 0,
        };
        const rawBookedTickets = bookingStatistics.bookedTickets;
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
          bookedTickets !== null &&
          ticketPrice !== null &&
          Number.isFinite(bookingStatistics.bookedRevenue) &&
          bookingStatistics.bookedRevenue >= 0
            ? bookingStatistics.bookedRevenue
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
  getConfirmedBookingStatistics,
  getConfirmedBookedTicketCounts,
  getTicketStatistics: defaultController.getTicketStatistics,
  isValidCapacity,
  isValidTicketPrice,
};
