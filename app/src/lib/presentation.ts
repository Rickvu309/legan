import { useMemo } from 'react'
import type { Person } from '../../../shared/index.ts'
import { useStore } from './store.ts'

type TextShape = (text: string) => string

export function useDisplayPeople(): Person[] {
  const people = useStore(s => s.people)
  const first = useStore(s => s.settings.preferences.names === 'First name')
  return useMemo(() => first ? people.map(p => ({ ...p, name: p.first || p.name.split(' ')[0]! })) : people, [people, first])
}

const original: TextShape = text => text
const time24: TextShape = text => text?.replace(/\b(\d{1,2}):(\d\d)\s?([AP])M\b/g, (_, hour, minute, period) => {
  const h = Number(hour) % 12 + (period === 'P' ? 12 : 0)
  return String(h).padStart(2, '0') + ':' + minute
})

export function useTime(): TextShape {
  return useStore(s => s.settings.preferences.timeFormat === '24-hour' ? time24 : original)
}

const vi: Record<string, string> = {
  Home: 'Trang chủ', Inbox: 'Hộp thư', Work: 'Công việc', Reviews: 'Duyệt', Search: 'Tìm kiếm',
  Settings: 'Cài đặt', 'Legan agent': 'Trợ lý Legan', 'Sidebar options': 'Tùy chọn thanh bên',
  Help: 'Trợ giúp', 'Team menu': 'Menu nhóm', 'No notifications': 'Không có thông báo',
  Issues: 'Nhiệm vụ', Documents: 'Tài liệu', 'New issue': 'Tạo nhiệm vụ', Favorites: 'Yêu thích',
  Workspace: 'Không gian làm việc', Initiatives: 'Sáng kiến', Projects: 'Dự án', Views: 'Chế độ xem',
  Automations: 'Tự động hóa', Members: 'Thành viên', Teams: 'Nhóm', More: 'Thêm', 'Your teams': 'Nhóm của bạn',
  'Add team': 'Thêm nhóm', Preferences: 'Tùy chọn', 'Workspace settings': 'Cài đặt không gian làm việc',
  'Invite and manage members': 'Mời và quản lý thành viên', 'Switch workspace': 'Chuyển không gian làm việc', 'Log out': 'Đăng xuất',
  'Inbox options': 'Tùy chọn hộp thư', 'Mark all as read': 'Đánh dấu tất cả đã đọc', 'Archive read': 'Lưu trữ mục đã đọc',
  Filter: 'Lọc', Display: 'Hiển thị', All: 'Tất cả', Unread: 'Chưa đọc', Mentions: 'Lượt nhắc',
  'Assigned to me': 'Giao cho tôi', 'From Legan': 'Từ Legan', Snoozed: 'Đã tạm ẩn',
  Archive: 'Lưu trữ', 'Archive notification': 'Lưu trữ thông báo', 'Mark as read': 'Đánh dấu đã đọc', 'Mark as unread': 'Đánh dấu chưa đọc', 'Open issue': 'Mở nhiệm vụ',
  'No notifications match': 'Không có thông báo phù hợp', 'Show all notifications': 'Hiện tất cả thông báo', 'All caught up': 'Đã đọc hết',
  'No notification selected': 'Chưa chọn thông báo', 'Snooze…': 'Tạm ẩn…', 'Remove snooze': 'Bỏ tạm ẩn',
  Order: 'Sắp xếp', 'Newest first': 'Mới nhất trước', 'Oldest first': 'Cũ nhất trước', Show: 'Hiển thị',
  'Read notifications': 'Thông báo đã đọc', 'Snoozed with the rest': 'Bao gồm mục tạm ẩn', Notifications: 'Thông báo',
  Notification: 'Thông báo',
  'New notifications show up here': 'Thông báo mới sẽ xuất hiện ở đây', 'Mark as done': 'Đánh dấu đã xong',
  Subscribe: 'Theo dõi', Unsubscribe: 'Bỏ theo dõi', Snooze: 'Tạm ẩn', Expand: 'Mở rộng', Collapse: 'Thu gọn',
  'Later today': 'Hôm nay', Tomorrow: 'Ngày mai', 'Next week': 'Tuần sau',
  'Unread only': 'Chỉ hiện mục chưa đọc', 'Show unreads only': 'Chỉ hiện mục chưa đọc', 'Display options': 'Tùy chọn hiển thị', 'Create new…': 'Tạo mới…',
  'to create an issue': 'để tạo nhiệm vụ', 'to start a chat': 'để trò chuyện với trợ lý', 'to start an agent chat': 'để trò chuyện với trợ lý', 'Notification settings': 'Cài đặt thông báo', 'Go to settings': 'Mở cài đặt',
  'Add filter…': 'Thêm bộ lọc…', 'Add Filter…': 'Thêm bộ lọc…', 'Notification type': 'Loại thông báo', From: 'Từ', Team: 'Nhóm', Project: 'Dự án',
  Initiative: 'Sáng kiến', 'Issue priority': 'Độ ưu tiên', 'Issue status': 'Trạng thái', 'Issue status type': 'Loại trạng thái', Assignments: 'Lượt giao việc',
  'Agent updates': 'Cập nhật từ trợ lý', Priority: 'Ưu tiên', Other: 'Khác', Read: 'Đã đọc', 'Priority inbox': 'Hộp thư ưu tiên', 'Enable priority inbox': 'Bật hộp thư ưu tiên',
  'Group unread by': 'Nhóm mục chưa đọc theo', 'Group unreads by': 'Nhóm mục chưa đọc theo', 'No grouping': 'Không nhóm', Ordering: 'Sắp xếp',
  Newest: 'Mới nhất', Oldest: 'Cũ nhất', 'Show snoozed': 'Hiện mục tạm ẩn', 'Show unread first': 'Hiện mục chưa đọc trước',
  'No matching notifications': 'Không có thông báo phù hợp',
  'No unread notifications': 'Không có thông báo chưa đọc', 'Clear filters': 'Xóa bộ lọc', 'Back to inbox': 'Quay lại hộp thư',
}
const translated: TextShape = text => vi[text] ?? text
export function useNavigationLabel(): TextShape {
  return useStore(s => s.settings.preferences.language === 'Tiếng Việt' ? translated : original)
}
