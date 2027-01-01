import { PlusSquare, Share } from 'lucide-react';
import type { ReactNode } from 'react';
import { Modal } from '@/components/ui/Modal';

interface InstallPromptModalProps {
  open: boolean;
  onClose: () => void;
  isIOS: boolean;
  isSafari: boolean;
  isInAppBrowser: boolean;
  canPromptDirectly: boolean;
  onDirectPrompt?: () => void;
}

export function InstallPromptModal({
  open,
  onClose,
  isIOS,
  isInAppBrowser,
  canPromptDirectly,
  onDirectPrompt,
}: InstallPromptModalProps) {
  if (!open) return null;
  const direct = canPromptDirectly && !isInAppBrowser && !isIOS;

  const steps: ReactNode[] = isInAppBrowser
    ? [
        '打開右上角或右下角的「⋯」選單',
        '選「在預設瀏覽器中開啟」',
        '在 Safari 或 Chrome 裡再按一次「加到主畫面」',
      ]
    : isIOS
      ? [
          <>
            按 Safari 下方的分享按鈕 <Share className="inline h-4 w-4 align-[-3px]" aria-hidden />
          </>,
          <>
            往下滑，選「加入主畫面」{' '}
            <PlusSquare className="inline h-4 w-4 align-[-3px]" aria-hidden />
          </>,
          '按右上角的「新增」',
        ]
      : ['打開瀏覽器右上角的「⋮」選單', '選「安裝應用程式」或「加到主畫面」', '按「安裝」確認'];

  return (
    <Modal
      title="加到主畫面"
      hint={
        isInAppBrowser
          ? '你正在 LINE、Facebook 之類的 App 裡瀏覽，要先換到一般瀏覽器。'
          : '之後從桌面圖示打開，就是全螢幕的 Stocktify。'
      }
      onClose={onClose}
      className="max-w-md"
      footer={
        direct ? (
          <>
            <button type="button" onClick={onClose} className="btn">
              先不要
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                onDirectPrompt?.();
                onClose();
              }}
            >
              加到主畫面
            </button>
          </>
        ) : (
          <button type="button" onClick={onClose} className="btn">
            知道了
          </button>
        )
      }
    >
      {!direct && (
        <ol className="space-y-3 text-sm text-slate-700 dark:text-zinc-300">
          {steps.map((step, i) => (
            <li key={i} className="flex gap-3">
              <span className="num w-4 shrink-0 font-num font-bold text-brand">{i + 1}</span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
      )}
    </Modal>
  );
}
