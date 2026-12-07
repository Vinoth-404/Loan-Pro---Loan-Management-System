import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { extractApiError } from '../../services/api'
import FormField from '../ui/FormField'
import ModalShell from '../ui/ModalShell'
import StatusBanner from '../ui/StatusBanner'

function getInitialFormState(initialRole) {
  if (initialRole) {
    return {
      roleName: initialRole.roleName || '',
    }
  }
  return {
    roleName: '',
  }
}

export default function RoleFormModal({
  isOpen,
  mode,
  initialRole,
  onClose,
  onSave,
}) {
  const nameInputRef = useRef(null)

  const [form, setForm] = useState(() => getInitialFormState(initialRole))
  const [nameError, setNameError] = useState('')
  const [apiError, setApiError] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  useEffect(() => {
    if (!isOpen) return
    requestAnimationFrame(() => {
      nameInputRef.current?.focus()
    })
  }, [isOpen])

  if (!isOpen) return null

  const isEdit = mode === 'edit'

  const handleDialogClose = () => {
    if (!isSaving) {
      onClose()
    }
  }

  const validateForm = () => {
    const trimmedName = form.roleName.trim().replace(/\s+/g, ' ')
    if (!trimmedName) {
      setNameError('Role name is required.')
      return false
    }
    if (trimmedName.length < 2 || trimmedName.length > 60) {
      setNameError('Role name must be between 2 and 60 characters.')
      return false
    }
    setNameError('')
    return true
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (isSaving) return
    setApiError('')

    if (!validateForm()) return

    setIsSaving(true)
    try {
      await onSave({
        roleName: form.roleName.trim().replace(/\s+/g, ' '),
      })
      onClose()
    } catch (error) {
      setApiError(
        extractApiError(
          error,
          `Failed to ${isEdit ? 'update' : 'create'} custom role.`,
        ),
      )
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <ModalShell
      isOpen={isOpen}
      title={isEdit ? 'Edit Custom Role' : 'Add New Role'}
      size="md"
      disabled={isSaving}
      closeLabel="Close role dialog"
      onClose={handleDialogClose}
    >
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4 p-6">
        {apiError ? <StatusBanner tone="error" message={apiError} /> : null}

        <FormField
          id="custom-role-name"
          name="roleName"
          label="Role Name"
          compact
          value={form.roleName}
          onChange={(event) => {
            if (nameError) setNameError('')
            setForm((prev) => ({ ...prev, roleName: event.target.value }))
          }}
          error={nameError}
          required
          disabled={isSaving}
          maxLength={60}
          inputRef={nameInputRef}
        />

        <div className="flex items-center justify-end gap-2.5 border-t border-[#E5E7EB] pt-4">
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="inline-flex h-10 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white px-4 text-xs font-medium text-[#111111] transition-colors hover:border-[#111111] disabled:cursor-not-allowed disabled:opacity-50"
          >
            Cancel
          </button>

          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#111111] px-4 text-xs font-medium text-white transition-colors hover:bg-[#262626] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isSaving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : null}
            {isSaving
              ? 'Saving...'
              : isEdit
                ? 'Save Role'
                : 'Create Role'}
          </button>
        </div>
      </form>
    </ModalShell>
  )
}
