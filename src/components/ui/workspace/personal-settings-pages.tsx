import { useEffect, useId, useLayoutEffect, useState } from 'react';
import { Check, Laptop, LockKeyhole } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { setDevicePermission, useDevicePermissions, type MediaDevice } from '@/lib/device-permissions';
import { isWorkspaceTheme, usePersonalPreferences, workspaceThemes, type PersonalPreferences, type WorkspaceTheme } from '@/lib/personal-preferences';
import { useSpellcheck } from '@/lib/spellcheck';
import './personal-settings.css';

export function AppPermissionsPage() {
  const state = useDevicePermissions();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(action: () => Promise<unknown>, fallback: string) {
    setBusy(true); setError('');
    try { await action(); }
    catch (cause) { setError(typeof cause === 'string' ? cause : fallback); }
    finally { setBusy(false); }
  }
  return <section className="space-y-4">
    <h2 className="text-lg font-semibold">Micro và camera</h2>
    <p className="text-sm text-ui-secondary">Tùy chọn này chỉ cho phép SpaceLess yêu cầu sử dụng thiết bị. Windows quản lý quyền truy cập riêng. Cho phép không tự bật micro hoặc camera.</p>
    {state.status === 'loading' && <p role="status">Đang đọc quyền thiết bị…</p>}
    {state.status === 'unsupported' && <p className="text-sm text-ui-muted">Chỉ có thể đổi tùy chọn trên bản SpaceLess đóng gói cho Windows.</p>}
    {state.status === 'error' && <p role="alert">Không đọc được quyền thiết bị. Hãy mở lại ứng dụng.</p>}
    {state.status === 'ready' && (['microphone', 'camera'] as const).map(device => {
      const label = device === 'microphone' ? 'Micro' : 'Camera';
      return <div key={device} className="flex flex-wrap items-end justify-between gap-3 border-b border-white/10 py-3">
        <label className="grid gap-2 text-sm">{label}
          <select className="rounded border border-white/15 bg-ui-canvas p-2" disabled={busy} value={state.policy[device] ? 'allow' : 'block'} onChange={event => change(device, event.target.value === 'allow')}>
            <option value="allow">Cho phép SpaceLess yêu cầu</option><option value="block">Chặn</option>
          </select>
        </label>
        <button className="workspace-action rounded border border-white/15 px-3 py-2 text-sm" type="button" disabled={busy} aria-label={`Mở Cài đặt Windows cho ${label}`} onClick={() => void run(() => invoke('open_media_settings', { device }), 'Không mở được Cài đặt Windows.')}>Mở Cài đặt Windows</button>
      </div>;
    })}
    {error && <p role="alert" className="text-sm text-[#ffa8b5]">{error}</p>}
  </section>;
  function change(device: MediaDevice, allowed: boolean) {
    void run(() => setDevicePermission(device, allowed), 'Không lưu được quyền thiết bị.');
  }
}

type PreferenceField = { key: Exclude<keyof PersonalPreferences, 'theme'>; label: string; description: string };
const devicePages: Record<string, { title: string; description: string; fields: PreferenceField[] }> = {
  'Hiển thị': {
    title: 'Bố cục tin nhắn',
    description: 'Điều chỉnh cách hiển thị tin nhắn trong kênh và cuộc trò chuyện.',
    fields: [
      { key: 'condensed', label: 'Tin nhắn gọn hơn', description: 'Giảm khoảng cách giữa các tin nhắn trong phòng và tin nhắn trực tiếp.' },
      { key: 'largeChat', label: 'Chữ trò chuyện lớn', description: 'Tăng cỡ chữ nội dung tin nhắn để dễ đọc.' },
    ],
  },
  'Trợ năng': {
    title: 'Đọc và chuyển động',
    description: 'Một không gian dễ đọc và dễ sử dụng hơn.',
    fields: [
      { key: 'reduceMotion', label: 'Giảm chuyển động', description: 'Tắt hiệu ứng chuyển động trong không gian làm việc. Tùy chọn của hệ điều hành luôn được tôn trọng.' },
      { key: 'highContrast', label: 'Tăng tương phản', description: 'Tăng độ tương phản của chữ phụ và đường phân cách.' },
    ],
  },
};

const unavailablePages: Record<string, { title: string; description: string; note: string; fields: { label: string; description: string }[] }> = {
  'Dữ liệu và bảo mật': {
    title: 'Khả năng hiển thị',
    description: 'Thông tin cá nhân và quyền riêng tư của bạn.',
    note: 'Các quyền bên dưới chưa có tùy chọn cập nhật từ máy chủ. Trạng thái hiện tại không được thay đổi tại đây.',
    fields: [
      { label: 'Cho phép tìm bằng email', description: 'Chưa hỗ trợ thay đổi khả năng tìm tài khoản theo email.' },
      { label: 'Hiện trạng thái hoạt động', description: 'Chưa hỗ trợ tùy chỉnh chia sẻ trạng thái trực tuyến.' },
    ],
  },
  'Thông báo': {
    title: 'Cách nhận thông báo',
    description: 'Theo dõi tin mới và lời mời trong SpaceLess.',
    note: 'Thông báo trong ứng dụng được quản lý tại biểu tượng chuông. Thông báo hệ thống và âm thanh chưa được tích hợp.',
    fields: [
      { label: 'Thông báo trên máy tính', description: 'Chưa hỗ trợ gửi thông báo khi ứng dụng ở nền.' },
      { label: 'Âm thanh tin nhắn', description: 'Chưa hỗ trợ phát âm thanh khi nhận tin mới.' },
      { label: 'Xem trước nội dung', description: 'Chưa hỗ trợ tùy chỉnh nội dung thông báo hệ thống.' },
    ],
  },
  'Giọng nói và video': {
    title: 'Thiết bị và đầu vào',
    description: 'Chuẩn bị cho lần gặp tiếp theo trong phòng thoại.',
    note: 'Sử dụng các nút micro, camera và chia sẻ màn hình ngay trong phòng thoại. Thiết bị hiện theo lựa chọn mặc định của hệ thống.',
    fields: [
      { label: 'Thiết bị micro và loa', description: 'Chưa hỗ trợ lưu thiết bị riêng từ trang cài đặt này.' },
      { label: 'Nhấn để nói', description: 'Chưa hỗ trợ phím tắt để bật micro khi giữ phím.' },
    ],
  },
  'Hệ thống': {
    title: 'Hành vi ứng dụng',
    description: 'SpaceLess trên thiết bị của bạn.',
    note: 'Các tùy chọn hệ điều hành bên dưới chưa được tích hợp. Những lựa chọn hiển thị và trợ năng chỉ được lưu trên thiết bị này.',
    fields: [
      { label: 'Mở cùng máy tính', description: 'Chưa hỗ trợ tự khởi động khi đăng nhập máy.' },
      { label: 'Thu nhỏ khi đóng cửa sổ', description: 'Chưa hỗ trợ giữ ứng dụng trong khay hệ thống.' },
      { label: 'Tăng tốc phần cứng', description: 'Do trình duyệt hoặc hệ điều hành quản lý.' },
    ],
  },
};

export function WorkspacePreferences() {
  const [preferences] = usePersonalPreferences();
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.toggleAttribute('data-chat-condensed', preferences.condensed);
    root.toggleAttribute('data-chat-large', preferences.largeChat);
    root.toggleAttribute('data-workspace-reduce-motion', preferences.reduceMotion);
    root.toggleAttribute('data-workspace-high-contrast', preferences.highContrast);
    return () => {
      root.removeAttribute('data-chat-condensed');
      root.removeAttribute('data-chat-large');
      root.removeAttribute('data-workspace-reduce-motion');
      root.removeAttribute('data-workspace-high-contrast');
    };
  }, [preferences]);
  return null;
}

const themeOptions = Object.keys(workspaceThemes).filter(isWorkspaceTheme);
const catppuccinOptions: WorkspaceTheme[] = ['catppuccin-latte', 'catppuccin-frappe', 'catppuccin-macchiato', 'catppuccin'];
const themeGroups = [
  { options: themeOptions.filter(theme => !catppuccinOptions.includes(theme)) },
  { title: 'Catppuccin', options: catppuccinOptions },
];

function ThemePicker({ value, onChange }: { value: WorkspaceTheme; onChange: (theme: WorkspaceTheme) => void }) {
  const id = useId();
  return <fieldset aria-describedby={`${id}-help`} className="theme-picker">
    <legend>Màu nền chủ đề</legend>
    <p id={`${id}-help`} className="mb-4 text-sm leading-6 text-ui-muted">Áp dụng cho không gian làm việc và màn hình đăng nhập trên thiết bị này.</p>
    {themeGroups.map(({ title, options }) => <div key={options[0]} className="theme-group">
      {title && <h2 className="theme-group-title">{title}</h2>}
      <div className={title ? 'theme-options theme-options-catppuccin' : 'theme-options'}>
        {options.map(theme => <label className="theme-option" key={theme}>
          <input type="radio" className="sr-only" name={id} value={theme} checked={value === theme} onChange={() => onChange(theme)} />
          <span className="theme-art" data-workspace-theme={theme} aria-hidden="true">
            <span className="theme-art-window">
              <span className="theme-art-rail" />
              <span className="theme-art-content"><i /><i /></span>
            </span>
          </span>
          <span className="theme-option-caption">
            {workspaceThemes[theme]}
            {value === theme && <Check size={16} aria-hidden="true" />}
          </span>
        </label>)}
      </div>
    </div>)}
  </fieldset>;
}

function PreferenceToggle({ label, description, checked, onChange }: { label: string; description: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return <label className="flex cursor-pointer items-start justify-between gap-5 border-b border-white/10 py-5 last:border-0">
    <span><strong className="block text-sm font-medium">{label}</strong><span className="mt-2 block text-sm leading-6 text-ui-muted">{description}</span></span>
    <input type="checkbox" aria-label={label} checked={checked} onChange={event => onChange(event.target.checked)} className="mt-1 size-5 shrink-0 accent-ui-accent" />
  </label>;
}

export function PersonalSettingsPage({ section }: { section: string }) {
  const [preferences, setPreference] = usePersonalPreferences();
  const [spellcheck, setSpellcheck] = useSpellcheck();
  const [saveNotice, setSaveNotice] = useState('');
  const page = devicePages[section];
  const unavailable = unavailablePages[section];
  useEffect(() => { setSaveNotice(''); }, [section]);
  function announcePreference(persisted: boolean, detail = 'Đã lưu lựa chọn trên thiết bị này.') {
    setSaveNotice(persisted ? detail : 'Đã áp dụng cho phiên này. Thiết bị không cho phép lưu lựa chọn.');
  }

  if (section === 'Quyền ứng dụng') return <div className="mt-8"><AppPermissionsPage /></div>;
  if (page) return <div className="mt-8 space-y-6">
    {section === 'Hiển thị' ? <ThemePicker value={preferences.theme} onChange={theme => {
      announcePreference(setPreference('theme', theme), `Đã lưu chủ đề ${workspaceThemes[theme]} trên thiết bị này.`);
    }} /> : <p className="text-sm leading-6 text-ui-secondary">{page.description}</p>}
    {section === 'Hiển thị' && <p role="status" className="theme-save-status text-sm text-ui-signal">{saveNotice}</p>}
    <section className="rounded-xl border border-white/10 bg-ui-canvas p-5 sm:p-6">
      <h2 className="text-base font-semibold">{page.title}</h2>
      <p className="mt-2 flex items-start gap-2 text-sm leading-6 text-ui-muted"><Laptop size={16} className="mt-1 shrink-0"/>Ap dụng ngay trong SpaceLess và lưu trên thiết bị này.</p>
      {page.fields.map(field => <PreferenceToggle key={field.key} label={field.label} description={field.description} checked={preferences[field.key]} onChange={enabled => {
        announcePreference(setPreference(field.key, enabled));
      }}/>)}
      {section !== 'Hiển thị' && <p role="status" className="mt-3 text-sm text-ui-signal">{saveNotice}</p>}
    </section>
    {section === 'Hiển thị' && <section aria-label="Xem trước tin nhắn" className="rounded-xl border border-white/10 p-5">
      <h2 className="mb-4 text-sm font-semibold text-ui-muted">Xem trước tin nhắn</h2>
      <article className="workspace-message"><p className="mb-2 text-xs text-ui-muted">Bạn <span className="ml-2">10:30</span></p><p className="workspace-message-text w-fit rounded-xl bg-ui-accent p-4 text-sm leading-relaxed text-ui-accent-ink">Hẹn gặp mọi người trong phòng trò chuyện!</p></article>
      <article className="workspace-message mt-5"><p className="mb-2 text-xs text-ui-muted">SpaceLess <span className="ml-2">10:31</span></p><p className="workspace-message-text w-fit rounded-xl bg-ui-raised p-4 text-sm leading-relaxed">Không gian quen thuộc, dễ đọc hơn.</p></article>
    </section>}
    {section === 'Trợ năng' && <p className="text-sm leading-6 text-ui-muted">Dùng Tab để di chuyển giữa các điều khiển và Escape để đóng cài đặt. Liên kết trong tin nhắn luôn có gạch chân.</p>}
  </div>;

  if (section === 'Quyền hạn tin nhắn') return <div className="mt-8 space-y-6">
    <p className="text-sm leading-6 text-ui-secondary">Điều chỉnh cách soạn tin và xem quyền nhận tin hiện tại.</p>
    <section className="rounded-xl border border-white/10 bg-ui-canvas p-5 sm:p-6">
      <h2 className="text-base font-semibold">Cuộc trò chuyện của bạn</h2>
      <div className="mt-5 flex items-start gap-3 rounded-lg bg-white/5 p-4"><Check size={18} className="mt-1 shrink-0 text-ui-signal"/><p className="text-sm leading-6 text-ui-secondary">Tin nhắn trực tiếp được gửi giữa bạn bè. Khi chặn hoặc hủy kết bạn, lịch sử chuyển sang chỉ đọc.</p></div>
      <PreferenceToggle label="Kiểm tra chính tả" description="Gạch chân từ có thể sai khi soạn tin nhắn. Dùng chung lựa chọn với trang Ngôn ngữ và thời gian." checked={spellcheck} onChange={setSpellcheck}/>
      <div className="border-t border-white/10 pt-5"><h3 className="text-sm font-medium">Xác nhận đã đọc</h3><p className="mt-2 text-sm leading-6 text-ui-muted">Chưa hỗ trợ bật hoặc tắt xác nhận đã đọc.</p></div>
    </section>
  </div>;

  if (!unavailable) return null;
  return <div className="mt-8 space-y-6">
    <p className="text-sm leading-6 text-ui-secondary">{unavailable.description}</p>
    <section className="rounded-xl border border-white/10 bg-ui-canvas p-5 sm:p-6">
      <h2 className="text-base font-semibold">{unavailable.title}</h2>
      <p className="mt-3 text-sm leading-6 text-ui-muted">{unavailable.note}</p>
      <div className="mt-3 divide-y divide-white/10">{unavailable.fields.map(field => <div key={field.label} className="flex flex-wrap items-start justify-between gap-3 py-5">
        <div className="min-w-0 flex-1"><h3 className="text-sm font-medium">{field.label}</h3><p className="mt-2 text-sm leading-6 text-ui-muted">{field.description}</p></div>
        <span className="flex shrink-0 items-center gap-1.5 rounded-full border border-white/10 px-2.5 py-1 text-xs text-ui-muted"><LockKeyhole size={12}/>Chưa hỗ trợ</span>
      </div>)}</div>
    </section>
  </div>;
}
