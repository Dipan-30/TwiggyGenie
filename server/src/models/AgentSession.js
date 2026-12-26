import mongoose from 'mongoose';

const messageSchema = new mongoose.Schema(
  {
    role: { type: String, required: true, enum: ['user', 'assistant'] },
    text: { type: String, required: true },
    toolCalls: { type: [mongoose.Schema.Types.Mixed], default: [] },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const agentSessionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    messages: { type: [messageSchema], default: [] },
    sessionAllergens: { type: [String], default: [] },
    latestPreview: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { timestamps: true }
);

export const AgentSession = mongoose.model('AgentSession', agentSessionSchema);
