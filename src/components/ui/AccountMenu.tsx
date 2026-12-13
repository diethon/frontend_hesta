import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { FileText, LogOut, Sparkles } from 'lucide-react';
import { useSessionActions } from '../../routes/useRouteSession';
import { useAppSelector } from '../../store/hooks';
import { selectCurrentUser } from '../../store/selectors';
import { UserAvatar } from './UserAvatar';

const itemClass = 'flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-xs font-semibold transition-colors hover:bg-surface-hover';

export function AccountMenu({ initial }: { initial?: string }) {
  const user = useAppSelector(selectCurrentUser);
  const { logout } = useSessionActions();
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);

  if (!user) return null;

  return (
    <div
      className="relative shrink-0"
      ref={container}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') {
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        type="button"
        ref={trigger}
        className="avatar"
        aria-label="Tài khoản cá nhân"
        aria-expanded={open}
        title={user.fullName || 'Tài khoản'}
        onClick={() => setOpen((value) => !value)}
      >
        <UserAvatar src={user.avatarUrl} name={user.fullName || user.email || initial || '?'} />
      </button>
      {open && (
        <div className="absolute right-0 top-full z-50 mt-2 w-56 rounded-2xl border border-line bg-surface py-1.5 text-text shadow-xl">
          <div className="border-b border-line px-4 py-2">
            <div className="truncate text-sm font-bold">{user.fullName}</div>
            <div className="truncate text-xs text-muted">{user.email}</div>
          </div>
          <div className="p-1">
            <Link to="/contracts" className={itemClass} onClick={() => setOpen(false)}>
              <FileText className="size-4 text-primary" />
              Hợp đồng lắp đặt
            </Link>
            <Link to="/profile" className={itemClass} onClick={() => setOpen(false)}>
              <Sparkles className="size-4 text-primary" />
              Hồ sơ &amp; Bảo mật
            </Link>
          </div>
          <div className="border-t border-line p-1">
            <button type="button" className={`${itemClass} cursor-pointer text-error`} onClick={logout}>
              <LogOut className="size-4" />
              Đăng xuất
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
