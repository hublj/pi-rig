import type { MessagePart } from '@/types/api'

/**
 * One step of an agent turn: the reasoning that decided on an action, the tool
 * call it made, and that call's result. Grouping happens at render time so a
 * harness upgrade only ever touches this function, never the transcript
 * components or the session files they read.
 */
export interface WorkStep {
  key: string
  parts: MessagePart[]
}

/** Stable key for a part: tool calls keep their semantic id across streaming splices. */
function partKey(part: MessagePart, index: number): string {
  if (part.type === 'toolCall' && part.id) return part.id
  return part.partId ?? `${part.type}:${index}`
}

function toolCalls(step: WorkStep): number {
  return step.parts.filter((part) => part.type === 'toolCall').length
}

function toolResults(step: WorkStep): number {
  return step.parts.filter((part) => part.type === 'toolResult').length
}

/** A narrative, notice, agent or compaction row stands alone: no call may join it. */
function absorbsAction(step: WorkStep): boolean {
  return step.parts.every((part) => part.type === 'thinking' || part.type === 'toolCall' || part.type === 'toolResult')
}

/**
 * Whether a grouped step is an action the turn actually took — it dispatched a
 * tool call or received a tool result. A reasoning-only group is commentary on
 * the work, so it stays out of step counts and step numbering.
 */
export function isActionStep(step: Pick<WorkStep, 'parts'>): boolean {
  return step.parts.some((part) => part.type === 'toolCall' || part.type === 'toolResult')
}

/**
 * The step a result answers: results carry no call id, so they pair with the
 * most recent call that is still unanswered.
 */
function stepAwaitingResult(steps: WorkStep[]): WorkStep | undefined {
  // Oldest unanswered call wins: parallel calls answer in dispatch order, so
  // scanning from the tail would park the first result on the last call.
  for (const step of steps) {
    if (toolCalls(step) > toolResults(step)) return step
  }
  return undefined
}

/**
 * Splits a message's activity parts into steps:
 *
 * - a `thinking` part opens a step (consecutive reasoning shares one step);
 * - a tool call joins the open step, or opens its own when that step already
 *   made a call — two calls in a row are two steps;
 * - a tool result attaches to the step whose call it answers;
 * - compaction and agent messages each stand alone.
 *
 * Narrative parts are not part of a step, so callers pass only the activity
 * slice they want stepped.
 */
export function groupWorkSteps(parts: MessagePart[]): WorkStep[] {
  const steps: WorkStep[] = []
  parts.forEach((part, index) => {
    const tail = steps.at(-1)
    const open = tail && absorbsAction(tail) ? tail : undefined
    if (part.type === 'thinking') {
      if (open && toolCalls(open) === 0) open.parts.push(part)
      else steps.push({ key: partKey(part, index), parts: [part] })
      return
    }
    if (part.type === 'toolCall') {
      if (open && toolCalls(open) === 0) open.parts.push(part)
      else steps.push({ key: partKey(part, index), parts: [part] })
      return
    }
    if (part.type === 'toolResult') {
      const owner = stepAwaitingResult(steps)
      if (owner) owner.parts.push(part)
      else steps.push({ key: partKey(part, index), parts: [part] })
      return
    }
    if (part.type === 'compaction' || part.type === 'agentMessage' || part.type === 'text' || part.type === 'image') {
      steps.push({ key: partKey(part, index), parts: [part] })
    }
  })
  return steps
}
