import { Server } from 'socket.io';

let ioInstance: Server | null = null;

export function setIO(io: Server): void {
  ioInstance = io;
}

export function getIO(): Server | null {
  return ioInstance;
}

export const meetingRoom = (meetingId: string) => `meeting:${meetingId}`;
export const userRoom = (userId: string) => `user:${userId}`;

export function emitToMeeting(meetingId: string, event: string, payload: unknown): void {
  ioInstance?.to(meetingRoom(meetingId)).emit(event, payload);
}

export function emitToUser(userId: string, event: string, payload: unknown): void {
  ioInstance?.to(userRoom(userId)).emit(event, payload);
}
