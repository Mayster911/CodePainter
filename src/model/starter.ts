import type { Project, Tag } from '../core/types';
import { STARTER_EXTENSIONS } from '../shared/constants';

/** Build the starter project written by "Initialize Code Painter". */
export function createStarterProject(): Project {
  return {
    version: 1,
    fileExtensions: [...STARTER_EXTENSIONS],
    perspectives: [],
  };
}
