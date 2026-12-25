import { createContext, useContext, type Context } from 'react';

export const WorkspaceActivity: Context<boolean> = createContext<boolean>(true);

export function useWorkspaceActivity(): boolean {
  return useContext(WorkspaceActivity);
}
