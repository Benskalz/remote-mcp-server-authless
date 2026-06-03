import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { McpAgent } from "agents/mcp";
import { z } from "zod";

// Extend global Env with an optional server-side fallback key
interface Env {
	NANSWAP_PAY_KEY?: string;
}

const BASE_URL = "https://api.nanswap.com/pay";

export class MyMCP extends McpAgent {
	server = new McpServer({
		name: "Nanswap Pay",
		version: "1.0.0",
	});

	// Read key from DO storage (client-provided) or fall back to env secret
	private async getApiKey(): Promise<string | null> {
		const storage = (this as any).ctx?.storage as
			| DurableObjectStorage
			| undefined;
		if (storage) {
			const stored = await storage.get<string>("nanswap_pay_key");
			if (stored) return stored;
		}
		return (this as any).env?.NANSWAP_PAY_KEY ?? null;
	}

	async init() {
		// Configure API key for this session
		this.server.registerTool(
			"configure",
			{
				description:
					"Set your Nanswap Pay API key for this session. Call this once before using any authenticated tools. The key is stored in this session's Durable Object storage.",
				inputSchema: {
					apiKey: z
						.string()
						.describe("Your Nanswap Pay secret API key (x-nanswap-pay-key)"),
				},
			},
			async ({ apiKey }: { apiKey: string }) => {
				const storage = (this as any).ctx?.storage as
					| DurableObjectStorage
					| undefined;
				if (!storage) {
					return {
						content: [
							{ type: "text", text: "Error: Durable Object storage unavailable." },
						],
					};
				}
				await storage.put("nanswap_pay_key", apiKey);
				return {
					content: [
						{ type: "text", text: "API key configured. You can now use all Nanswap Pay tools." },
					],
				};
			},
		);

		// Create a new payment invoice
		this.server.registerTool(
			"create_order",
			{
				description:
					"Create a new Nanswap Pay payment invoice. Returns a deposit address the customer should send funds to. Requires an API key (use configure tool first).",
				inputSchema: {
					priceAmount: z.number().describe("Amount to charge in priceCurrency"),
					payinCurrency: z
						.string()
						.describe(
							"Cryptocurrency the customer pays with (e.g. XNO, BAN, XDG)",
						),
					priceCurrency: z
						.string()
						.optional()
						.describe(
							"Currency for pricing (e.g. USD, EUR). Defaults to payout currency",
						),
					invoiceId: z
						.string()
						.max(128)
						.optional()
						.describe("Your internal order ID (max 128 chars)"),
					callbackUrl: z
						.string()
						.optional()
						.describe("Webhook URL for payment status notifications"),
					successUrl: z
						.string()
						.optional()
						.describe("Redirect URL after successful payment"),
					cancelUrl: z.string().optional().describe("Redirect URL on cancellation"),
					payoutAddress: z
						.string()
						.optional()
						.describe("Override payout address (dynamic payout only)"),
					payoutCurrency: z.string().optional().describe("Override payout currency"),
				},
			},
			async (params: {
				priceAmount: number;
				payinCurrency: string;
				priceCurrency?: string;
				invoiceId?: string;
				callbackUrl?: string;
				successUrl?: string;
				cancelUrl?: string;
				payoutAddress?: string;
				payoutCurrency?: string;
			}) => {
				const apiKey = await this.getApiKey();
				if (!apiKey) {
					return {
						content: [
							{
								type: "text",
								text: "Error: No API key found. Call the configure tool first with your Nanswap Pay API key.",
							},
						],
					};
				}

				const body: Record<string, unknown> = {
					priceAmount: params.priceAmount,
					payinCurrency: params.payinCurrency,
				};
				if (params.priceCurrency !== undefined)
					body.priceCurrency = params.priceCurrency;
				if (params.invoiceId !== undefined) body.invoiceId = params.invoiceId;
				if (params.callbackUrl !== undefined)
					body.callbackUrl = params.callbackUrl;
				if (params.successUrl !== undefined) body.successUrl = params.successUrl;
				if (params.cancelUrl !== undefined) body.cancelUrl = params.cancelUrl;
				if (params.payoutAddress !== undefined)
					body.payoutAddress = params.payoutAddress;
				if (params.payoutCurrency !== undefined)
					body.payoutCurrency = params.payoutCurrency;

				const response = await fetch(`${BASE_URL}/order`, {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						"x-nanswap-pay-key": apiKey,
					},
					body: JSON.stringify(body),
				});

				const data = await response.json();
				return {
					content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
				};
			},
		);

		// Get order status
		this.server.registerTool(
			"get_order",
			{
				description:
					"Retrieve the current status of a Nanswap Pay invoice by its ID. No authentication required.",
				inputSchema: {
					id: z
						.string()
						.describe("The invoiceId returned when the order was created"),
				},
			},
			async ({ id }: { id: string }) => {
				const url = new URL(`${BASE_URL}/order`);
				url.searchParams.set("id", id);

				const response = await fetch(url.toString());
				const data = await response.json();
				return {
					content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
				};
			},
		);

		// Estimate order amount before creating
		this.server.registerTool(
			"get_order_estimate",
			{
				description:
					"Preview the estimated amount a customer needs to pay before creating an invoice. Authentication optional — uses API key if available.",
				inputSchema: {
					payinCurrency: z
						.string()
						.describe(
							"Cryptocurrency the customer will pay with (e.g. XNO, BAN)",
						),
					priceAmount: z.number().describe("Amount to charge"),
					priceCurrency: z
						.string()
						.optional()
						.describe(
							"Currency for pricing (e.g. USD). Defaults to payout currency",
						),
					payoutCurrency: z.string().optional().describe("Override payout currency"),
				},
			},
			async (params: {
				payinCurrency: string;
				priceAmount: number;
				priceCurrency?: string;
				payoutCurrency?: string;
			}) => {
				const url = new URL(`${BASE_URL}/order-estimate`);
				url.searchParams.set("payinCurrency", params.payinCurrency);
				url.searchParams.set("priceAmount", String(params.priceAmount));
				if (params.priceCurrency !== undefined)
					url.searchParams.set("priceCurrency", params.priceCurrency);
				if (params.payoutCurrency !== undefined)
					url.searchParams.set("payoutCurrency", params.payoutCurrency);

				const headers: Record<string, string> = {};
				const apiKey = await this.getApiKey();
				if (apiKey) headers["x-nanswap-pay-key"] = apiKey;

				const response = await fetch(url.toString(), { headers });
				const data = await response.json();
				return {
					content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
				};
			},
		);

		// List all invoices
		this.server.registerTool(
			"list_invoices",
			{
				description:
					"List all Nanswap Pay invoices for your merchant account, sorted by most recent, paginated at 20 per page. Requires an API key (use configure tool first).",
				inputSchema: {
					page: z
						.number()
						.int()
						.positive()
						.optional()
						.describe("Page number (default: 1)"),
				},
			},
			async ({ page }: { page?: number }) => {
				const apiKey = await this.getApiKey();
				if (!apiKey) {
					return {
						content: [
							{
								type: "text",
								text: "Error: No API key found. Call the configure tool first with your Nanswap Pay API key.",
							},
						],
					};
				}

				const url = new URL(`${BASE_URL}/invoices`);
				if (page !== undefined) url.searchParams.set("page", String(page));

				const response = await fetch(url.toString(), {
					headers: { "x-nanswap-pay-key": apiKey },
				});
				const data = await response.json();
				return {
					content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
				};
			},
		);

		// Get available payin currencies
		this.server.registerTool(
			"get_payin_currencies",
			{
				description:
					"Get all cryptocurrencies available for customer payments on Nanswap Pay.",
				inputSchema: {},
			},
			async () => {
				const response = await fetch(`${BASE_URL}/payin-currencies`);
				const data = await response.json();
				return {
					content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
				};
			},
		);

		// Get available fiat/pricing currencies
		this.server.registerTool(
			"get_fiat_currencies",
			{
				description:
					"Get all fiat and crypto currencies available for pricing on Nanswap Pay (e.g. USD, EUR, XNO).",
				inputSchema: {},
			},
			async () => {
				const response = await fetch(`${BASE_URL}/fiat-currencies`);
				const data = await response.json();
				return {
					content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
				};
			},
		);
	}
}

export default {
	fetch(request: Request, env: Env, ctx: ExecutionContext) {
		const url = new URL(request.url);

		if (url.pathname === "/mcp") {
			return MyMCP.serve("/mcp").fetch(request, env, ctx);
		}

		return new Response("Not found", { status: 404 });
	},
};
