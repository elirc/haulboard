import { Module } from '@nestjs/common';
import { MessageProvider } from './message-provider';
import { MessageSender } from './message-sender';
import { MessagesController } from './messages.controller';
import { MessagesService } from './messages.service';
import { MockMessageProvider } from './mock-message-provider';

/** Depends on no other module, so that every module can send something. */
@Module({
  controllers: [MessagesController],
  providers: [
    MessagesService,
    MessageSender,
    { provide: MessageProvider, useClass: MockMessageProvider },
  ],
  exports: [MessagesService],
})
export class MessagesModule {}
