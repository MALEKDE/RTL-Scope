module Lane #(parameter WIDTH = 4)(
    input [2:WIDTH+1] data,
    input [1:0] constants,
    output [WIDTH+1:0] result,
    inout io
);
assign result = {constants, data};
endmodule

module Fixture #(parameter WIDTH = 4)(
    input [WIDTH+3:0] data,
    output [WIDTH+1:0] first, second,
    inout io
);
for (genvar lane=0; lane<2; lane=lane+1) begin : lanes
    if (lane == 0) begin : first_lane
        Lane #(.WIDTH(WIDTH)) u(data[WIDTH+1:2], 2'b10, first, io);
    end else begin : second_lane
        Lane #(.WIDTH(WIDTH)) u(data[WIDTH-1:0], 2'b01, second, io);
    end
end
endmodule
