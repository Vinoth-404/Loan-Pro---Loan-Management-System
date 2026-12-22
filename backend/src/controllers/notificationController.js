const notificationService = require('../services/notificationService');

async function listNotifications(req, res) {
  const data = await notificationService.listNotifications({
    query: req.query,
    auth: req.auth,
  });
  res.status(200).json(data);
}

async function getUnreadCount(req, res) {
  const summary = await notificationService.getUnreadCount({
    auth: req.auth,
  });
  res.status(200).json(summary);
}

async function markAsRead(req, res) {
  const result = await notificationService.markAsRead({
    notificationId: req.params.id,
    auth: req.auth,
  });
  res.status(200).json({
    message: 'Notification marked as read.',
    ...result,
  });
}

async function markAllAsRead(req, res) {
  const result = await notificationService.markAllAsRead({
    auth: req.auth,
  });
  res.status(200).json({
    message: 'All notifications marked as read.',
    ...result,
  });
}

module.exports = {
  listNotifications,
  getUnreadCount,
  markAsRead,
  markAllAsRead,
};
