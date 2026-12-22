import { LibraryRepository } from "./libraryRepositoryHelpers-04-library-repository.js";
import { makeTypeLabel } from "./libraryRepositoryHelpers-01-library-source-mode.js";

export const libraryRepository = new LibraryRepository();

export const libraryTypeLabel = makeTypeLabel;
