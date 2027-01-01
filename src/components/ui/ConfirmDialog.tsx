import type { ReactNode } from 'react';
import { Modal } from './Modal';

/** 會覆蓋或刪除資料的動作，先說清楚後果再執行 */
export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  danger,
  onConfirm,
  onClose,
}: {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal
      title={title}
      onClose={onClose}
      className="max-w-md"
      footer={
        <>
          <button type="button" onClick={onClose} className="btn">
            取消
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onConfirm();
            }}
            className={danger ? 'btn border-transparent bg-rose-600 text-white hover:border-transparent hover:bg-rose-700 hover:text-white dark:border-transparent dark:bg-rose-600 dark:text-white dark:hover:bg-rose-700' : 'btn btn-primary'}
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      <div className="space-y-2 text-sm text-slate-600 dark:text-zinc-300">{children}</div>
    </Modal>
  );
}
