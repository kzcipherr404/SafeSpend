import { useEffect, useRef, type ReactNode } from 'react'

interface ModalDialogProps {
  open?: boolean
  labelledBy: string
  className?: string
  variant?: 'center' | 'sheet'
  closeOnBackdrop?: boolean
  onClose: () => void
  children: ReactNode
}

export function ModalDialog({
  open = true,
  labelledBy,
  className,
  variant = 'center',
  closeOnBackdrop = true,
  onClose,
  children,
}: ModalDialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const pressedOutsideRef = useRef(false)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (!open) {
      if (dialog.open) {
        if (typeof dialog.close === 'function') dialog.close()
        else dialog.removeAttribute('open')
      }
      return
    }
    if (!dialog.open) {
      if (typeof dialog.showModal === 'function') {
        dialog.showModal()
      } else {
        dialog.setAttribute('open', '')
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (typeof dialog.showModal === 'function') return
      if (event.key === 'Escape') {
        event.preventDefault()
        onCloseRef.current()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      if (dialog.open) {
        if (typeof dialog.close === 'function') dialog.close()
        else dialog.removeAttribute('open')
      }
    }
  }, [open])

  const isOutside = (clientX: number, clientY: number) => {
    const dialog = ref.current
    if (!dialog) return false
    const rect = dialog.getBoundingClientRect()
    return clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={labelledBy}
      className={`modal-dialog modal-${variant}${className ? ` ${className}` : ''}`}
      {...(closeOnBackdrop ? { closedby: 'any' } : { closedby: 'closerequest' })}
      onCancel={(event) => {
        event.preventDefault()
        onCloseRef.current()
      }}
      onClose={() => {
        if (open) onCloseRef.current()
      }}
      onPointerDown={(event) => {
        if (!closeOnBackdrop) return
        pressedOutsideRef.current = isOutside(event.clientX, event.clientY)
      }}
      onPointerUp={(event) => {
        if (!closeOnBackdrop) return
        if (pressedOutsideRef.current && isOutside(event.clientX, event.clientY)) {
          onCloseRef.current()
        }
        pressedOutsideRef.current = false
      }}
    >
      {children}
    </dialog>
  )
}

interface ConfirmDialogProps {
  title: string
  description: string
  confirmLabel: string
  cancelLabel?: string
  destructive?: boolean
  onConfirm: () => void | Promise<void>
  onCancel: () => void
}

export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  destructive = true,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <ModalDialog labelledBy="confirm-dialog-title" className="confirm-dialog" onClose={onCancel}>
      <div className="confirm-dialog-body">
        <div className="eyebrow">{destructive ? 'PLEASE CONFIRM' : 'CONFIRM ACTION'}</div>
        <h1 id="confirm-dialog-title">{title}</h1>
        <p>{description}</p>
        <div className="confirm-dialog-actions">
          <button type="button" className="cancel-button" autoFocus onClick={onCancel}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={destructive ? 'danger-button' : 'primary-button'}
            onClick={() => {
              void onConfirm()
            }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </ModalDialog>
  )
}
