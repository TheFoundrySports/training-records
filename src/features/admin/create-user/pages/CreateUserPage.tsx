import React, { useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card'
import { useCreateUser } from '../hooks/useCreateUser'
import { useCreateInvite } from '../hooks/useCreateInvite'
import { validateCreateUserPassword } from '../lib/password-rules'

// The password rules are applied when the admin submits "Create User" (see
// `validateCreateUserPassword`), so the "Send Invite" flow stays independent of them.
const createUserFormSchema = z.object({
  email: z.string().email('Invalid email address'),
  password: z.string(),
})

type CreateUserFormData = z.infer<typeof createUserFormSchema>

export function CreateUserPage() {
  const [successMessage, setSuccessMessage] = useState<string | null>(null)
  const [inviteUrl, setInviteUrl] = useState<string | null>(null)
  const { createUser, isLoading: isCreating, error: createError } = useCreateUser()
  const { createInvite, isLoading: isInviting, error: inviteError } = useCreateInvite()
  const errorRef = React.useRef<HTMLParagraphElement>(null)

  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors },
  } = useForm<CreateUserFormData>({
    resolver: zodResolver(createUserFormSchema),
  })

  async function handleCreateUser(data: CreateUserFormData) {
    setSuccessMessage(null)
    setInviteUrl(null)

    const validation = validateCreateUserPassword(data.password)
    if (!validation.valid) {
      setError('password', {
        message: validation.message ?? 'Password does not meet the requirements',
      })
      return
    }

    try {
      const result = await createUser({ email: data.email, password: data.password })
      if (result) {
        setSuccessMessage(`User created successfully (ID: ${result.user_id})`)
        reset()
      }
    } catch {
      setTimeout(() => errorRef.current?.focus(), 50)
    }
  }

  async function handleSendInvite(data: CreateUserFormData) {
    setSuccessMessage(null)
    setInviteUrl(null)
    try {
      const result = await createInvite({ email: data.email })
      if (result) {
        setInviteUrl(result.invite_url ?? null)
        setSuccessMessage(
          result.notification_sent === false
            ? 'Invitation created, but the email could not be sent. Share the URL below.'
            : 'Invitation sent successfully',
        )
        reset()
      }
    } catch {
      setTimeout(() => errorRef.current?.focus(), 50)
    }
  }

  const hasError = createError || inviteError

  return (
    <div className="container mx-auto px-4 py-8 max-w-2xl">
      <h1 className="text-2xl font-semibold mb-6">Create User</h1>

      <Card>
        <CardHeader>
          <CardDescription>
            Create a new user directly or send an invitation email
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                placeholder="user@example.com"
                autoComplete="email"
                {...register('email')}
              />
              {errors.email && (
                <p className="text-sm text-destructive">{errors.email.message}</p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                autoComplete="new-password"
                {...register('password')}
              />
              <p className="text-xs text-muted-foreground">
                8+ characters with an uppercase letter, a lowercase letter, a number and a symbol
              </p>
              {errors.password && (
                <p className="text-sm text-destructive">{errors.password.message}</p>
              )}
            </div>

            {hasError && (
              <p ref={errorRef} role="alert" aria-live="assertive" aria-atomic="true" className="text-sm font-medium text-destructive">
                {createError ?? inviteError}
              </p>
            )}

            {successMessage && (
              <div className="rounded-md bg-green-50 p-3 text-sm text-green-800 border border-green-200">
                {successMessage}
              </div>
            )}

            {inviteUrl && (
              <div className="space-y-2">
                <Label htmlFor="invite-url">Invitation URL</Label>
                <Input
                  id="invite-url"
                  type="text"
                  readOnly
                  value={inviteUrl}
                  className="font-mono text-xs"
                />
                <p className="text-xs text-muted-foreground">
                  Share this URL with the invited user
                </p>
              </div>
            )}

            <div className="flex gap-3">
              <Button
                type="button"
                variant="default"
                disabled={isCreating || isInviting}
                onClick={() => void handleSubmit(handleCreateUser)()}
              >
                {isCreating ? 'Creating…' : 'Create User'}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={isCreating || isInviting}
                onClick={() => void handleSubmit(handleSendInvite)()}
              >
                {isInviting ? 'Sending…' : 'Send Invite'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
