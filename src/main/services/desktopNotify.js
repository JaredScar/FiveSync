import { Notification } from 'electron'

export function notifyDesktop(title, body) {
  if (!Notification.isSupported()) return
  try {
    new Notification({ title, body }).show()
  } catch (err) {
    console.error('Desktop notification failed:', err.message)
  }
}
