import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import FormField from '../ui/FormField'
import ModalShell from '../ui/ModalShell'
import StatusBanner from '../ui/StatusBanner'
import { extractApiError } from '../../services/api'

function getInitialFormState(initialRecord) {
  if (initialRecord) {
    return {
      name: initialRecord.name || '',
    }
  }

  return {
    name: '',
  }
}

export default function MasterDataFormModal({
  isOpen,
  mode,
  category,
  initialRecord,
  onClose,
  onSave,
}) {
  const nameInputRef = useRef(null)

  const [form, setForm] = useState(() => getInitialFormState(initialRecord))
  const [nameError, setNameError] = useState('')
  const [apiError, setApiError] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  useEffect(() => {
    if (!isOpen) return
    requestAnimationFrame(() => {
      nameInputRef.current?.focus()
    })
  }, [isOpen])

  const handleDialogClose = () => {
    if (!isSaving) {
      onClose()
    }
  }

  const validateForm = () => {
    const trimmedName = form.name.trim()
    if (!trimmedName) {
      setNameError(`${category.singularLabel} name is required.`)
      return false
    }
    if (trimmedName.length < 2 || trimmedName.length > 100) {
      setNameError('Name must be between 2 and 100 characters.')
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

    const payload = {
      name: form.name.trim(),
    }

    setIsSaving(true)
    try {
      await onSave(payload)
      onClose()
    } catch (error) {
      setApiError(
        extractApiError(
          error,
          `Failed to ${mode === 'edit' ? 'update' : 'create'} ${category.singularLabel.toLowerCase()}.`
        )
      )
    } finally {
      setIsSaving(false)
    }
  }

  const modalTitle =
    mode === 'edit'
      ? `Edit ${category?.singularLabel || 'Record'}`
      : `Add ${category?.singularLabel || 'Record'}`

  return (
    <ModalShell
      isOpen={isOpen}
      title={modalTitle}
      size="md"
      disabled={isSaving}
      onClose={handleDialogClose}
    >
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4 p-6">
        {apiError ? (
          <StatusBanner
            tone="error"
            title="Unable to save record"
            message={apiError}
          />
        ) : null}

        <FormField
          id="master-record-name"
          name="name"
          label="Name"
          compact
          value={form.name}
          onChange={(e) => {
            setForm((prev) => ({ ...prev, name: e.target.value }))
            if (nameError) setNameError('')
          }}
          error={nameError}
          required
          disabled={isSaving}
          inputRef={nameInputRef}
        />

        <div className="flex items-center justify-end gap-2.5 border-t border-[#E5E7EB] pt-4">
          <button
            type="button"
            onClick={handleDialogClose}
            disabled={isSaving}
            className="inline-flex h-10 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white px-4 text-xs font-medium text-[#111111] transition-colors hover:border-[#111111] disabled:cursor-not-allowed disabled:opacity-50"
          >
            Cancel
          </button>

          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#111111] px-4 text-xs font-medium text-white transition-colors hover:bg-[#262626] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isSaving ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Saving...
              </>
            ) : mode === 'edit' ? (
              'Save Changes'
            ) : (
              'Create Record'
            )}
          </button>
        </div>
      </form>
    </ModalShell>
  )
}
