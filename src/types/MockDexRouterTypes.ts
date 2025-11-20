import { z } from "zod";
import { OrderStatus } from "@prisma/client";

export { OrderStatus };

// Request/Response Types
export const ExecuteOrderSchema = z.object({
  tokenIn: z.string().min(1, "Token In is required"),
  tokenOut: z.string().min(1, "Token Out is required"),
  amount: z.number().positive("Amount must be positive"),
  slippageBps: z
    .number()
    .int()
    .min(1, "slippageBps must be at least 1")
    .max(5000, "slippageBps must be at most 5000")
    .default(100),
});

export type ExecuteOrderRequest = z.infer<typeof ExecuteOrderSchema>;

export interface ExecuteOrderResponse {
  orderId: string;
}

// Domain Types
export interface DexQuote {
  dex: "raydium" | "meteora";
  price: number;
  fee: number;
  totalCost: number;
}

export interface OrderUpdateEvent {
  orderId: string;
  status: OrderStatus;
  data?: {
    dex?: string;
    txHash?: string;
    error?: string;
    quotes?: DexQuote[];
    selectedDex?: string;
    stage?:
      | "pending"
      | "routing"
      | "building"
      | "submitted"
      | "confirmed"
      | "failed";
  };
  timestamp: string;
}

export interface OrderJobData {
  orderId: string;
  tokenIn: string;
  tokenOut: string;
  amount: number;
  slippageBps: number;
}

// WebSocket Message Types
export interface WebSocketMessage {
  type: "connected" | "update" | "error";
  data?: OrderUpdateEvent | { message: string };
}
