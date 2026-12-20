/** A composer image that is too large to inline travels as a local file path instead. */
export interface SaveComposerImageInput {
  name: string
  mimeType: string
  /** Standard base64 image bytes; strings cross the context bridge without structured-clone surprises. */
  data: string
}

export interface SavedComposerImage {
  path: string
  name: string
  size: number
}