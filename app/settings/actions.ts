"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { clearSessionCookie, currentUser, requestDevice, setSessionCookie } from "../../server/session";
import { readId } from "../../lib/forms";
import { parseColorMode, parsePrimaryColor } from "../../lib/theme";
import { createSession } from "../../server/auth/sessions";
import { changePassword, signOutOthers, signOutSession } from "../../server/auth/sign-in";
import { database } from "../../server/db/connection";
import { dismissVersion, setCheckUpdates } from "../../server/updates/updates";
import { AccountError, claimUser, setUserAppearance } from "../../server/users/users";

function settings(message: string): never {
  redirect("/settings/sign-in?" + new URLSearchParams({ notice: message }).toString());
}

function text(form: FormData, name: string) {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

export async function saveAppearance(_previous: string | null, form: FormData) {
  const user = await currentUser();
  const color = parsePrimaryColor(form.get("primaryColor"));
  if (!color) return "Choose a valid primary color.";
  const mode = parseColorMode(form.get("colorMode"));
  if (!mode) return "Choose a valid color mode.";
  setUserAppearance(database(), user.id, color, mode);
  revalidatePath("/", "layout");
  return null;
}

export async function saveUpdateCheck(form: FormData) {
  const user = await currentUser();
  setCheckUpdates(database(), user.id, form.get("check") !== null);
  revalidatePath("/", "layout");
}

export async function dismissUpdate(form: FormData) {
  const user = await currentUser();
  dismissVersion(database(), user.id, form.get("version"));
  revalidatePath("/");
}

export async function setUpSignIn(form: FormData) {
  const user = await currentUser();
  const password = text(form, "password");
  if (password !== text(form, "confirm")) settings("The passwords do not match");
  const db = database();
  try {
    claimUser(db, user.id, { username: text(form, "username"), password });
  } catch (error) {
    if (!(error instanceof AccountError)) throw error;
    settings(error.message);
  }
  await setSessionCookie(createSession(db, user.id, await requestDevice()).token, user.id);
  revalidatePath("/", "layout");
  settings("Sign-in is on");
}

export async function changeOwnPassword(form: FormData) {
  const user = await currentUser();
  const device = await requestDevice();
  let token: string;
  try {
    token = changePassword(database(), user.id, {
      current: text(form, "current"), next: text(form, "next"), confirm: text(form, "confirm"), device,
    }).token;
  } catch (error) {
    if (!(error instanceof AccountError)) throw error;
    settings(error.message);
  }
  await setSessionCookie(token, user.id);
  revalidatePath("/", "layout");
  settings("Password changed. Other devices are signed out");
}

export async function signOutDevice(form: FormData) {
  const user = await currentUser();
  const id = readId(form.get("session"));
  if (!signOutSession(database(), user.id, id)) settings("That device is already signed out");
  if (id === user.sessionId) {
    await clearSessionCookie();
    revalidatePath("/", "layout");
    redirect("/sign-in");
  }
  settings("Device signed out");
}

export async function signOutOtherDevices() {
  const user = await currentUser();
  if (user.sessionId !== null) signOutOthers(database(), user.id, user.sessionId);
  settings("Other devices are signed out");
}
