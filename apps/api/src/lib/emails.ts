import { config } from '../config.ts';
import type { Mail } from './mailer.ts';

/** Plain-text emails. Links always point at APP_URL. */

const sign = '\n\n— Drippy';

export const verifyEmailMail = (to: string, name: string, token: string): Mail => ({
  to,
  subject: 'Confirm your email for Drippy',
  text:
    `Hi ${name},\n\nConfirm that this is your email address by opening this link:\n\n` +
    `${config.appUrl}/verify-email/${token}\n\nThe link works for 48 hours. If you did not sign up for Drippy, ignore this email.` +
    sign,
});

export const resetPasswordMail = (to: string, name: string, token: string): Mail => ({
  to,
  subject: 'Reset your Drippy password',
  text:
    `Hi ${name},\n\nSomeone (hopefully you) asked to reset the password for this Drippy account. Choose a new password here:\n\n` +
    `${config.appUrl}/reset-password/${token}\n\nThe link works for 1 hour. If you did not ask for this, ignore this email; your password stays the same.` +
    sign,
});

export const inviteMail = (to: string, inviterName: string, workspaceName: string, link: string): Mail => ({
  to,
  subject: `${inviterName} invited you to ${workspaceName} on Drippy`,
  text:
    `Hi,\n\n${inviterName} invited you to the ${workspaceName} workspace on Drippy.\n\nAccept the invite here:\n\n${link}\n\n` +
    `Sign up or sign in with this email address (${to}). The link works for 14 days.` +
    sign,
});

export const securityNoticeMail = (to: string, name: string, what: string): Mail => ({
  to,
  subject: `Drippy security notice: ${what}`,
  text:
    `Hi ${name},\n\nThis is a note that ${what} on your Drippy account just now.\n\n` +
    `If this was you, there is nothing to do. If it was not, reset your password at ${config.appUrl}/forgot-password and tell the person who runs your Drippy.` +
    sign,
});

export const accountDeletedMail = (to: string, name: string): Mail => ({
  to,
  subject: 'Your Drippy account was deleted',
  text:
    `Hi ${name},\n\nYour Drippy account and your personal data were deleted. Tasks and comments you wrote stay with your teams, without your name.\n\n` +
    `If you did not do this, tell the person who runs your Drippy straight away.` +
    sign,
});

const WHAT: Record<string, string> = {
  assigned: 'assigned you to',
  mentioned: 'mentioned you on',
  commented: 'commented on',
  status_changed: 'changed the status of',
};

export const notificationMail = (to: string, actor: string, kind: string, taskTitle: string, workspaceName: string, link: string): Mail => ({
  to,
  subject: `${actor} ${WHAT[kind] ?? 'updated'} "${taskTitle}"`,
  text:
    `${actor} ${WHAT[kind] ?? 'updated'} "${taskTitle}" in ${workspaceName}.\n\nOpen it: ${link}\n\n` +
    `Choose which emails you get under Your account.` +
    sign,
});

export interface DigestItem {
  actor: string;
  kind: string;
  taskTitle: string;
  link: string;
}

/** One email a day with everything new, grouped by workspace. */
export const digestMail = (to: string, name: string, byWorkspace: { workspaceName: string; items: DigestItem[] }[]): Mail => {
  const total = byWorkspace.reduce((n, w) => n + w.items.length, 0);
  const body = byWorkspace
    .map((w) => `${w.workspaceName}\n` + w.items.map((i) => `- ${i.actor} ${WHAT[i.kind] ?? 'updated'} "${i.taskTitle}"\n  ${i.link}`).join('\n'))
    .join('\n\n');
  return {
    to,
    subject: `Your Drippy digest: ${total} new ${total === 1 ? 'update' : 'updates'}`,
    text: `Hi ${name},\n\nHere is what happened since your last digest.\n\n${body}\n\nChoose which emails you get under Your account.` + sign,
  };
};
