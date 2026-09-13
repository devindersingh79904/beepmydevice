/** Here, not in components/, so hooks/useToast needn't import a component. */
export type ToastTone = 'success' | 'error' | 'info';

export interface ToastMessage {
  id: string;
  tone: ToastTone;
  text: string;
}
