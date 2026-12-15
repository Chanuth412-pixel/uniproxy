import { inspectNowPaymentsProductionConfiguration } from "../app/lib/payments/nowpayments.server";

const report = inspectNowPaymentsProductionConfiguration();
console.log(JSON.stringify(report));
if (!report.configurationValid) process.exitCode = 1;
