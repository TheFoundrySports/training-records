import { useMutation } from '@tanstack/react-query'
import { EDGE_FUNCTION_PROVIDER_TIMEOUT_MS } from '@/lib/edge-function'
import { supabase } from '@/lib/supabase'

interface WorkoutNotesAIInput {
  notes: string
}

interface WorkoutNotesAIResult {
  enhanced_notes: string
}

export function useWorkoutNotesAI() {
  const mutation = useMutation({
    mutationFn: async (input: WorkoutNotesAIInput): Promise<WorkoutNotesAIResult> => {
      const { data, error } = await supabase.functions.invoke<WorkoutNotesAIResult>(
        'workout-notes-ai',
        {
          body: {
            notes: input.notes,
          },
          // The function asks an AI provider for the enhanced notes: the
          // bound a provider call gets, not the one a database call gets.
          timeout: EDGE_FUNCTION_PROVIDER_TIMEOUT_MS,
        },
      )

      if (error) {
        throw new Error(error.message ?? 'AI enhancement failed')
      }

      if (!data) {
        throw new Error('No data returned from AI enhancement')
      }

      return data
    },
  })

  return {
    enhance: mutation.mutate,
    enhanceAsync: mutation.mutateAsync,
    isPending: mutation.isPending,
    error: mutation.error,
    reset: mutation.reset,
  }
}
