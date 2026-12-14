const heading = document.querySelector('h1')
const message = document.querySelector('#message')
const openLink = document.querySelector('#open')
const fallback = document.querySelector('#fallback')
const help = document.querySelector('#help')

function show(title, description, href, hint) {
  document.title = title + ' · SpaceLess'
  heading.textContent = title
  message.textContent = description
  openLink.href = href
  openLink.hidden = false
  help.textContent = hint
  help.hidden = false
}

function reset(members) {
  const scheme = members ? 'spacelessmembers' : 'spacelessapp'
  const fragment = new URLSearchParams(location.hash.slice(1))
  const params = fragment.has('token') ? fragment : new URLSearchParams(location.search)
  const token = params.get('token')
  const state = params.get('state')
  const port = params.get('port')
  if ((fragment.has('token') && new URLSearchParams(location.search).has('token')) ||
      params.getAll('token').length !== 1 || !/^[a-fA-F0-9]{64}$/.test(token)) {
    heading.textContent = 'Liên kết khôi phục không hợp lệ'
    message.textContent = 'Liên kết có thể bị thiếu khi sao chép. Hãy mở lại thư mới nhất hoặc yêu cầu email khác.'
    const renew = document.querySelector('#renew')
    renew.href = scheme + '://forgot-password'
    renew.hidden = false
    help.textContent = 'Nếu ứng dụng không mở, vào SpaceLess trên Windows. Tại màn hình Đăng nhập, chọn Quên mật khẩu rồi nhập email của bạn.'
    help.hidden = false
    return
  }

  const app = scheme + '://reset-password/' + token
  show('Đặt lại mật khẩu', 'Liên kết chỉ dùng được một lần trong vòng 15 phút.', app,
    'Mở thư trên máy Windows đã cài SpaceLess và cho phép trình duyệt mở ứng dụng.')

  if (params.getAll('port').length !== 1 || !/^[1-9]\d{3,4}$/.test(port) ||
      Number(port) < 1024 || Number(port) > 65535 ||
      params.getAll('state').length !== 1 || !/^[A-Za-z0-9_-]{43}$/.test(state)) return

  const local = 'http://127.0.0.1:' + port + '/reset?' + new URLSearchParams({state, token})
  openLink.href = local
  openLink.textContent = 'Thử kết nối lại'
  help.textContent = 'Giữ cửa sổ SpaceLess đã yêu cầu email mở rồi thử lại. Nếu dùng máy khác, hãy mở thư trên máy Windows đã cài SpaceLess và cho phép trình duyệt mở ứng dụng.'
  fallback.href = app
  fallback.hidden = false
  if (!history.state?.attempted && performance.getEntriesByType('navigation')[0]?.type !== 'back_forward') {
    history.replaceState({attempted: true}, '')
    window.addEventListener('load', () => {
      setTimeout(() => location.assign(local), 0)
    }, {once: true})
  }
}

const invite = /^\/invite\/([A-Za-z0-9_-]{1,256})$/.exec(location.pathname)
if (invite && !location.search && !location.hash) {
  document.querySelector('#install').hidden = false
  show('Bạn được mời tham gia kênh', 'Đăng nhập để xem lời mời và xác nhận tham gia.',
    'spacelessapp://invite/' + invite[1],
    'Nếu SpaceLess không mở, hãy sao chép mã bên dưới. Trong ứng dụng, chọn Thêm kênh → Tham gia kênh rồi dán mã.')
  const code = document.querySelector('#code')
  const status = document.querySelector('#status')
  code.value = invite[1]
  document.querySelector('#invitation').hidden = false
  code.addEventListener('click', () => code.select())
  document.querySelector('#copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(code.value)
      status.textContent = 'Đã sao chép mã mời.'
    } catch {
      code.focus()
      code.select()
      status.textContent = 'Đã chọn mã. Nhấn Ctrl+C để sao chép.'
    }
  })
} else if (location.pathname === '/reset-password' || location.pathname === '/reset-password/members') {
  reset(location.pathname.endsWith('/members'))
}
