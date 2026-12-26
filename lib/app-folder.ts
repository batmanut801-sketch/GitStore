import { Directory, Paths } from "expo-file-system";

export const APP_FOLDER_NAME = "GitStore";

/** Folder inside the app's Documents directory; the iPhone Files app lists it under On My iPhone > GitStore. */
export const getAppFolder = (): Directory => {
  const dir = new Directory(Paths.document, APP_FOLDER_NAME);
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
};

export const isNativeStorage = (): boolean => process.env.EXPO_OS !== "web";

/** Human readable location shown in the UI. */
export const folderLocationLabel = (): string =>
  process.env.EXPO_OS === "ios"
    ? "Files app › On My iPhone › GitStore"
    : process.env.EXPO_OS === "android"
      ? "App storage › GitStore"
      : "Downloads folder in your browser (on iPhone: Files › On My iPhone › GitStore)";
