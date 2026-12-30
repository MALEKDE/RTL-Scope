module Control(input clk, input reset, input [4:0] opcode, output pc_load);
    wire [2:0] branch_code;
    wire branch_enable;
    Decode decoder (.opcode(opcode), .branch_code(branch_code));
    Sequencer sequencer (.clk(clk), .reset(reset), .branch_code(branch_code), .enable(branch_enable));
    Gate output_gate (.enable(branch_enable), .reset(reset), .pc_load(pc_load));
endmodule

module Decode(input [4:0] opcode, output [2:0] branch_code);
    assign branch_code = opcode[2:0] ^ 3'b010;
endmodule

module Sequencer(input clk, input reset, input [2:0] branch_code, output reg enable);
    always @(posedge clk)
        if (reset) enable <= 0;
        else enable <= branch_code == 3'b101;
endmodule

module Gate(input enable, input reset, output pc_load);
    assign pc_load = enable & ~reset;
endmodule
