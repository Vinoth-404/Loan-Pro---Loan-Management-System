import { useRef, useState } from 'react'

/**
 * Shared form state hook: clears field errors on input, validates on blur
 * after edit, and focuses the first invalid field on submit.
 */
export function useAuthForm(initialValues, validators) {
  const [values, setValues] = useState(initialValues)
  const [errors, setErrors] = useState({})
  const [touched, setTouched] = useState({})
  const fieldRefs = useRef({})
  const valuesRef = useRef(initialValues)

  const registerRef = (field) => (el) => {
    fieldRefs.current[field] = el
  }

  const runValidator = (field, nextValues) => {
    const validator = validators[field]
    return validator ? validator(nextValues[field], nextValues) : ''
  }

  const handleChange = (field) => (eventOrValue) => {
    const nextValue =
      typeof eventOrValue === 'string' || typeof eventOrValue === 'boolean'
        ? eventOrValue
        : eventOrValue?.target?.type === 'checkbox'
          ? Boolean(eventOrValue.target.checked)
          : eventOrValue?.target?.value ?? ''

    const nextValues = { ...valuesRef.current, [field]: nextValue }
    valuesRef.current = nextValues
    setValues(nextValues)

    setErrors((prev) => {
      const updated = { ...prev }
      for (const key of Object.keys(prev)) {
        if (prev[key]) {
          updated[key] = runValidator(key, nextValues)
        }
      }
      return updated
    })
  }

  const handleBlur = (field) => () => {
    setTouched((prev) => ({ ...prev, [field]: true }))
    const error = runValidator(field, valuesRef.current)
    setErrors((prev) => ({ ...prev, [field]: error }))
  }

  const validateSingle = (field) => {
    setTouched((prev) => ({ ...prev, [field]: true }))
    const error = runValidator(field, valuesRef.current)
    setErrors((prev) => ({ ...prev, [field]: error }))
    if (error && fieldRefs.current[field]) {
      fieldRefs.current[field].focus()
    }
    return !error
  }

  const validateAll = (fieldsOrder) => {
    const currentValues = valuesRef.current
    const nextErrors = {}
    const nextTouched = {}
    let firstInvalidField = null

    for (const field of fieldsOrder) {
      nextTouched[field] = true
      const error = runValidator(field, currentValues)
      if (error) {
        nextErrors[field] = error
        if (!firstInvalidField) {
          firstInvalidField = field
        }
      }
    }

    setTouched((prev) => ({ ...prev, ...nextTouched }))
    setErrors(nextErrors)

    if (firstInvalidField && fieldRefs.current[firstInvalidField]) {
      fieldRefs.current[firstInvalidField].focus()
    }

    return !firstInvalidField
  }

  const setFieldError = (field, message) => {
    setErrors((prev) => ({ ...prev, [field]: message }))
    if (message && fieldRefs.current[field]) {
      fieldRefs.current[field].focus()
    }
  }

  return {
    values,
    errors,
    touched,
    registerRef,
    handleChange,
    handleBlur,
    setFieldError,
    validateSingle,
    validateAll,
  }
}
