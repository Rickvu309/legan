import { useMemo } from 'react'
import type { Person } from '../../../shared/index.ts'
import { useStore } from './store.ts'

type TextShape = (text: string) => string

export function useDisplayPeople(): Person[] {
  const people = useStore(s => s.people)
  const first = useStore(s => s.settings?.preferences?.names === 'First name')
  return useMemo(() => first ? people.map(p => ({ ...p, name: p.first || p.name.split(' ')[0]! })) : people, [people, first])
}

const original: TextShape = text => text
const time24: TextShape = text => text?.replace(/\b(\d{1,2}):(\d\d)\s?([AP])M\b/g, (_, hour, minute, period) => {
  const h = Number(hour) % 12 + (period === 'P' ? 12 : 0)
  return String(h).padStart(2, '0') + ':' + minute
})

export function useTime(): TextShape {
  return useStore(s => s.settings?.preferences?.timeFormat === '24-hour' ? time24 : original)
}

export const FACTORY_ACCESS_WORDS = 'The person who started this work can’t use Factory in this project any more.'
const COMPUTER_ACCESS_WORDS = 'The person who started this work can no longer use this computer. Choose another computer and run it again.'
const BECAME_SHARED_WORDS = 'This computer is now shared. Run this work again to start it in shared mode.'
const STOPPED: Readonly<Record<string, string>> = { factory_access_lost: FACTORY_ACCESS_WORDS, computer_access_lost: COMPUTER_ACCESS_WORDS, shared_work: BECAME_SHARED_WORDS }
export const stopWords = (reason: string | null | undefined): string | null => reason && Object.hasOwn(STOPPED, reason) ? STOPPED[reason]! : null

const vi: Record<string, string> = {
  [FACTORY_ACCESS_WORDS]: 'Người bắt đầu công việc này không còn quyền dùng Factory trong dự án này.',
  [COMPUTER_ACCESS_WORDS]: 'Người bắt đầu công việc này không còn dùng được máy tính này. Hãy chọn máy tính khác và chạy lại.',
  [BECAME_SHARED_WORDS]: 'Máy tính này giờ được dùng chung. Hãy chạy lại công việc này để bắt đầu ở chế độ dùng chung.',
  Home: 'Trang chủ', Inbox: 'Hộp thư', Work: 'Công việc', Reviews: 'Duyệt', Search: 'Tìm kiếm',
  Settings: 'Cài đặt', 'Legan agent': 'Trợ lý Legan', 'Sidebar options': 'Tùy chọn thanh bên',
  Help: 'Trợ giúp', 'Team menu': 'Menu nhóm', 'No notifications': 'Không có thông báo',
  'An earlier update on Legan’s work': 'Cập nhật trước đây về việc Legan làm',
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
  'Your change wasn’t saved.': 'Thay đổi của bạn chưa được lưu.',
  'Your change wasn’t saved. Your text is kept so you can copy it.': 'Thay đổi của bạn chưa được lưu. Nội dung bạn viết vẫn được giữ để bạn sao chép.',
  '<n> changes weren’t saved.': '<n> thay đổi chưa được lưu.', Review: 'Xem lại', 'Copy text': 'Sao chép nội dung',
  'Only a workspace owner or admin can change or delete labels.': 'Chỉ chủ sở hữu hoặc quản trị viên của không gian làm việc mới có thể thay đổi hoặc xóa nhãn.',
  'Only a workspace owner or admin can change label descriptions.': 'Chỉ chủ sở hữu hoặc quản trị viên của không gian làm việc mới có thể thay đổi mô tả của nhãn.',
  'Delete “<name>”?': 'Xóa “<name>”?', 'Delete label': 'Xóa nhãn',
  'This removes the label from every issue and project that uses it. This can’t be undone.': 'Thao tác này gỡ nhãn khỏi mọi nhiệm vụ và dự án đang dùng nhãn. Bạn không thể hoàn tác.',
  'A label with this name already exists.': 'Đã có nhãn với tên này.',
  'This label wasn’t created. Create it again.': 'Nhãn này chưa được tạo. Hãy tạo lại.',
  'This label can’t be used here. Choose or create another one.': 'Không thể dùng nhãn này ở đây. Hãy chọn hoặc tạo nhãn khác.',
  'This label can’t be used here. Choose another one.': 'Không thể dùng nhãn này ở đây. Hãy chọn nhãn khác.',
  'Only a workspace owner or admin can change templates.': 'Chỉ chủ sở hữu hoặc quản trị viên của không gian làm việc mới có thể thay đổi mẫu.',
  'You can’t use this team here. Choose another one.': 'Bạn không thể dùng nhóm này ở đây. Hãy chọn nhóm khác.',
  'Only a workspace owner can change Home or the workspace’s details.': 'Chỉ chủ sở hữu không gian làm việc mới có thể thay đổi Trang chủ hoặc thông tin của không gian làm việc.',
  'Only a workspace owner can change what’s pinned to Home.': 'Chỉ chủ sở hữu không gian làm việc mới có thể thay đổi những mục được ghim trên Trang chủ.',
  'Only a workspace owner can import issues.': 'Chỉ chủ sở hữu không gian làm việc mới có thể nhập nhiệm vụ.',
  'Only a document’s owner can delete it, or restore it once it’s deleted.': 'Chỉ chủ sở hữu của tài liệu mới có thể xóa tài liệu hoặc khôi phục tài liệu đã xóa.',
  'This build can’t go on from here. Stop it and start a new one.': 'Bản dựng này không thể tiếp tục từ đây. Hãy dừng lại rồi bắt đầu một bản dựng mới.',
  'This build can’t go on from here. Stop it.': 'Bản dựng này không thể tiếp tục từ đây. Hãy dừng lại.',
  'Not started, because the person who put it in line left the workspace.': 'Chưa bắt đầu, vì người đưa vào hàng chờ đã rời không gian làm việc.',
  'No unread notifications': 'Không có thông báo chưa đọc', 'Clear filters': 'Xóa bộ lọc', 'Back to inbox': 'Quay lại hộp thư',
}
const translated: TextShape = text => vi[text] ?? text
export function useNavigationLabel(): TextShape {
  return useStore(s => s.settings?.preferences?.language === 'Tiếng Việt' ? translated : original)
}
