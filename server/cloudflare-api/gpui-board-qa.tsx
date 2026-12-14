import { createRoot } from 'react-dom/client';
import VoiceExcalidrawBoard from '@/components/ui/workspace/voice-excalidraw-board';
import { VoiceRoomCollaboration, voiceEventTopic, voiceSnapshotTopic } from '@/lib/voice-collaboration';

window.startBoard = async ({host,jwt}) => {
  const sdk=window.LivekitClient;
  const peer = window.peer = new sdk.Room();
  const local = peer.localParticipant;
  const board = window.board = new VoiceRoomCollaboration('web',{
    send:(data,reliable)=>local.publishData(new TextEncoder().encode(data),{reliable,topic:voiceEventTopic}),
    sendSnapshot:(data,destination)=>local.sendText(data,{topic:voiceSnapshotTopic,compress:false,
      destinationIdentities:destination?[destination]:[]})
  });
  peer.registerTextStreamHandler(voiceSnapshotTopic,async reader=>board.receiveSnapshot(await reader.readAll()));
  peer.on(sdk.RoomEvent.DataReceived,(data,participant,kind,topic)=>{
    if(topic===voiceEventTopic)board.receive(new TextDecoder().decode(data),{id:participant.identity,name:participant.identity});
  });
  await peer.connect(host,jwt);
  board.openBoard();
  createRoot(document.getElementById('app')).render(<VoiceExcalidrawBoard collaboration={board} />);
};
