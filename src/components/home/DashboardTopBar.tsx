import React, { useState, useRef, useEffect } from 'react';
import { AccountMenu } from '../ui/AccountMenu';
import { Icon, IconButton } from './HomeIcons';
import type { UserResponse } from '../../types/auth';
import type { HomeSummary } from '../../services/homeApi';
import { VoiceAssistantButton } from '../ui/VoiceAssistant';
import { NotificationBell } from '../notification/NotificationBell';
import { Pencil, Plus, Home } from 'lucide-react';

export type HomeOption = HomeSummary;

interface DashboardTopBarProps {
  user: UserResponse;
  currentHome: HomeOption | null;
  homesList: HomeOption[];
  onSelectHome: (home: HomeOption) => void;
  onOpenCreateHome: () => void;
  onOpenRenameHome: (home: HomeOption) => void;
  onSearchClick?: () => void;
  avgTemp?: number | null;
  avgHum?: number | null;
  totalDevices?: number;
  onlineDevices?: number;
  activePowerWatts?: number;
}

export const DashboardTopBar: React.FC<DashboardTopBarProps> = ({
  user,
  currentHome,
  homesList,
  onSelectHome,
  onOpenCreateHome,
  onOpenRenameHome,
  onSearchClick,
  avgTemp,
  avgHum,
  totalDevices,
  onlineDevices,
}) => {
  const [isHomeMenuOpen, setIsHomeMenuOpen] = useState(false);
  const homeRef = useRef<HTMLDivElement>(null);

  // Close menus on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (homeRef.current && !homeRef.current.contains(e.target as Node)) {
        setIsHomeMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Format date: e.g. "THỨ BA, 18 THÁNG 6"
  const now = new Date();
  const dateFormatted = new Intl.DateTimeFormat('vi-VN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  })
    .format(now)
    .toUpperCase();

  const hour = now.getHours();
  const greeting =
    hour < 12 ? 'Chào buổi sáng' : hour < 18 ? 'Chào buổi chiều' : 'Chào buổi tối';

  const userFirstName = user.fullName
    ? user.fullName.trim().split(' ').slice(-1)[0]
    : 'Minh';

  const userInitial = userFirstName.charAt(0).toUpperCase() || 'M';

  const handleMicClick = () => {
    const hiddenMic = document.getElementById('voice-assistant-btn');
    if (hiddenMic) {
      hiddenMic.click();
    }
  };

  const handleSearchClick = () => {
    if (onSearchClick) {
      onSearchClick();
    } else {
      const searchInput = document.querySelector<HTMLInputElement>('input[type="search"]');
      if (searchInput) searchInput.focus();
    }
  };

  return (
    <header className="topbar home-topbar">
      {/* Hidden native voice trigger to preserve voice engine pipeline */}
      <div className="sr-only">
        <VoiceAssistantButton />
      </div>

      <div className="topbar-greeting">
        <span className="eyebrow">{dateFormatted}</span>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
          <h2 className="max-w-full truncate max-sm:w-full">
            {greeting}, {userFirstName}
          </h2>

          {/* Quick Home Switcher Pill */}
          {homesList.length > 0 && (
            <div className="relative inline-block" ref={homeRef}>
              <button
                type="button"
                onClick={() => setIsHomeMenuOpen(!isHomeMenuOpen)}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--g1)] border border-[var(--border)] backdrop-blur-md text-[11px] font-semibold text-[var(--text)] shadow-2xs hover:bg-[var(--solid)] transition-all cursor-pointer"
                title="Đổi không gian ngôi nhà"
              >
                <Home className="w-3 h-3 text-primary" />
                <span className="max-w-[120px] truncate">{currentHome?.homeName || 'Chọn nhà'}</span>
                <Icon name="chevronDown" size={12} />
              </button>

              {isHomeMenuOpen && (
                <div className="absolute left-0 mt-1.5 w-60 rounded-2xl bg-[var(--solid)] border border-[var(--border)] shadow-xl py-1.5 z-50 animate-in fade-in zoom-in-95 duration-150">
                  <div className="px-3 py-1.5 border-b border-[var(--border)]">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--secondary)]">
                      Danh sách ngôi nhà
                    </span>
                  </div>

                  <div className="max-h-48 overflow-y-auto p-1">
                    {homesList.map((h) => (
                      <div
                        key={h.homeId}
                        className={`flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs transition-colors cursor-pointer ${
                          currentHome?.homeId === h.homeId
                            ? 'bg-primary/10 text-primary font-bold'
                            : 'text-[var(--text)] hover:bg-[var(--g1)]'
                        }`}
                        onClick={() => {
                          onSelectHome(h);
                          setIsHomeMenuOpen(false);
                        }}
                      >
                        <span className="truncate">{h.homeName}</span>
                        {h.role === 'OWNER' && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setIsHomeMenuOpen(false);
                              onOpenRenameHome(h);
                            }}
                            className="p-1 hover:text-primary text-[var(--secondary)]"
                            title="Đổi tên nhà"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="border-t border-[var(--border)] p-1">
                    <button
                      type="button"
                      onClick={() => {
                        setIsHomeMenuOpen(false);
                        onOpenCreateHome();
                      }}
                      className="w-full flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-primary font-semibold hover:bg-primary/5 rounded-xl transition-colors cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Thêm ngôi nhà mới</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Topbar Status Pills */}
          <div className="hidden sm:flex items-center gap-1.5">
            <div
              className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--g1)] border border-[var(--border)] text-[11px] font-medium text-[var(--text)] shadow-2xs"
              title="Nhiệt độ trung bình"
            >
              <Icon name="thermometer" size={13} />
              <span>{avgTemp != null ? `${avgTemp.toFixed(1)}°C` : '--°C'}</span>
            </div>
            <div
              className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--g1)] border border-[var(--border)] text-[11px] font-medium text-[var(--text)] shadow-2xs"
              title="Độ ẩm trung bình"
            >
              <Icon name="droplet" size={13} />
              <span>{avgHum != null ? `${avgHum.toFixed(0)}%` : '--%'}</span>
            </div>
            {totalDevices !== undefined && totalDevices > 0 && (
              <div
                className="hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--g1)] border border-[var(--border)] text-[11px] font-medium text-[var(--text)] shadow-2xs"
                title="Trạng thái thiết bị"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                <span>{onlineDevices ?? 0}/{totalDevices} kết nối</span>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="top-actions">
        <IconButton icon="search" label="Tìm kiếm" onClick={handleSearchClick} />
        <IconButton icon="mic" label="Điều khiển giọng nói" onClick={handleMicClick} />

        {/* Real Notification Bell with integrated dropdown */}
        <div className="relative">
          <NotificationBell />
        </div>

        <AccountMenu initial={userInitial} />
      </div>
    </header>
  );
};
