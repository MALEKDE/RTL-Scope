module Leaf(input absent, output undriven);
endmodule

module Uncertain(
    input clk,
    input [3:0] data,
    input [1:0] index,
    input [1:0] array_port [0:1],
    output chosen,
    output undriven,
    output reg stored,
    inout a, b
);
wire [1:0] memory [0:1];
assign memory[0] = data[1:0];
assign memory[1] = data[3:2];
assign chosen = memory[index[0]][index[1]];
tran bridge(a,b);
always @(posedge clk) stored <= array_port[0][0];
Leaf leaf(.absent(), .undriven(undriven));
endmodule
